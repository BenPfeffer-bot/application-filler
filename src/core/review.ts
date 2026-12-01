/**
 * Turns a fill into a review list: what was filled and from where, what deserves a second look,
 * and what still needs the candidate. Also keeps the state needed to undo the fill.
 */
import type { PromptAnswer } from "./answers.ts";
import { settle, startRun, type ChoiceRun } from "./choice.ts";
import { NOT_KEPT, REPLACED } from "./choose.ts";
import { fieldClass, questionPlaces } from "./eligibility.ts";
import { findElements, isOn, shownBy, type FieldDescriptor } from "./fields.ts";
import { answerLimit, isOpenQuestion, type Limit } from "./drafts.ts";
import { markField, outlineTarget, restoreField, setNativeValue, snapshotField, unmarkField, type FillResult, type Snapshot } from "./fill.ts";
import { isLegalStatement, type Assignment, type Origin } from "./ruleMatcher.ts";
import type { BlockNote } from "./sections.ts";
import { displayedValue } from "./widgets.ts";

/** What the panel and the cards say when a list couldn't be put back. */
export const UNDO_FAILED = "This list can't be undone here: change it back by hand";
/** The same for anything else: a text box, a draft, a file, a box to tick. */
export const UNDO_FAILED_OTHER = "This can't be undone here: change it back by hand";

/** A field the candidate picks from a list: a select or a custom dropdown. */
export const isList = (f: Pick<FieldDescriptor, "kind">) => f.kind === "select" || f.kind === "combobox";
/** What to say about a field undo didn't put back. */
export const undoFailedText = (list: boolean) => (list ? UNDO_FAILED : UNDO_FAILED_OTHER);

/** "open": an open question the candidate can draft an answer for (never counted as done). */
export type ReviewStatus = "check" | "needs" | "open" | "filled";

export interface ReviewItem {
  fieldId: string;
  label: string;
  section: string;
  /** What the field shows now ("" when it still needs the candidate). */
  value: string;
  origin: Origin | null;
  status: ReviewStatus;
  /** Why a field is in "check" or "needs". */
  reason?: string;
  required: boolean;
  undoable: boolean;
  /** Open questions: the answer's length limit. */
  limit?: Limit;
  /** Open questions: a draft was inserted (it still needs the candidate's edit). */
  inserted?: boolean;
  /** The right to work, visas, sponsorship: always to check, before everything else. */
  eligibility?: boolean;
  /** Undo was tried and couldn't put it back. */
  undoFailed?: boolean;
  /** A select or a custom dropdown (what is said when undo can't put it back). */
  list?: boolean;
  /** The Fill wrote it (an undo that fails outright answers for these only). */
  written?: boolean;
}

const ORDER: Record<ReviewStatus, number> = { check: 0, needs: 1, open: 2, filled: 3 };

/** A filled field can be undone, a dropdown only where its widget can put back what it held. */
const undoable = (snap: Snapshot | undefined) => snap?.kind !== "combobox" || snap.undoable === true;

function checkReason(f: FieldDescriptor, a: Assignment | undefined): string | undefined {
  if (!a || a.source !== "llm") return undefined;
  if (a.confidence === "low") return "Claude wasn't sure";
  if (a.origin === "inferred") return "Claude's judgment, not stated in your CV or answers";
  if (f.kind === "number") return "A number Claude worked out";
  return undefined;
}

/** Why an eligibility or employer answer is to be checked: a stored answer always stands behind it (see enforce.ts). */
function storedReason(a: Assignment | undefined, eligibility: boolean, answers: PromptAnswer[]): string {
  if (eligibility && answers.some((x) => x.id === a?.answerId && !questionPlaces({ label: x.label }).length)) return "Your saved answer doesn't say which country it's about";
  const question = answers.find((x) => x.id === a?.answerId)?.label;
  return question ? `From your answer "${question}": check it fits this job` : "Check it fits this job";
}

/** What a pre-filled field showed before we overwrote it. */
function previousText(f: FieldDescriptor): string {
  if (f.kind === "checkbox") return f.currentValue === "true" ? "ticked" : "unticked";
  return f.options?.find((o) => o.value === f.currentValue)?.label || f.currentValue;
}

/** What a fill did; a result from before dropdowns were proved has no grades, notes or changes. */
type Filled = Omit<FillResult, "grades" | "notes" | "changed"> & Partial<Pick<FillResult, "grades" | "notes" | "changed">>;

export function buildReview(fields: FieldDescriptor[], assignments: Assignment[], result: Filled, extraBlocks: BlockNote[] = [], answers: PromptAnswer[] = []): ReviewItem[] {
  const byField = new Map(assignments.map((a) => [a.fieldId, a]));
  const filled = new Set(result.filled);
  const skipped = new Map(result.skipped.map((s) => [s.fieldId, s.reason]));
  const changed = new Map(result.changed?.map((c) => [c.fieldId, c]));
  const labelOf = (id: string) => fields.find((f) => f.id === id)?.label || "another field";
  const items: ReviewItem[] = [];

  for (const f of fields) {
    const a = byField.get(f.id);
    const own = f.label || f.name || "Unlabelled field";
    // "Work Experience 2: Job Title": repeated blocks would otherwise list identical labels.
    const label = f.block && f.section && f.section !== own ? `${f.section}: ${own}` : own;
    const base = { fieldId: f.id, label, section: f.section, required: f.required, ...(isList(f) ? { list: true } : {}) };
    const change = changed.get(f.id);
    if (filled.has(f.id)) {
      // Overwrites (the site's CV reader filled it differently) are always listed for a second look.
      const eligibility = !!a && fieldClass(f) === "eligibility"; // not an upload, which has no assignment
      const why = eligibility || a?.use ? storedReason(a, eligibility, answers) : f.block && f.currentValue ? `Replaced "${previousText(f)}" with what your CV says` : checkReason(f, a);
      const closest = result.grades?.[f.id] === "contained" ? "Closest option: check it" : undefined;
      const reason = [why, result.notes?.[f.id], closest].filter(Boolean).join(". ") || undefined;
      items.push({
        ...base,
        value: result.shown[f.id] ?? "",
        origin: a?.origin ?? (f.kind === "file" ? "cv" : null),
        status: reason ? "check" : "filled",
        reason,
        undoable: undoable(result.snapshots[f.id]),
        written: true,
        ...(eligibility ? { eligibility } : {}),
      });
    } else if (skipped.has(f.id)) {
      const left = change ? `. It now shows "${change.after}"` : "";
      items.push({ ...base, value: change?.after ?? "", origin: a?.origin ?? null, status: "needs", reason: `Couldn't fill: ${skipped.get(f.id)}${left}`, undoable: false });
    } else if (change) {
      // The page's own doing (Country resets State): listed, never reverted.
      items.push({ ...base, value: change.after, origin: null, status: "check", reason: `Changed from "${change.before}" to "${change.after}" ${change.by ? `when ${labelOf(change.by)} was filled` : "while the page was read, before anything was filled"}`, undoable: false });
    } else if (!f.currentValue && isOpenQuestion(f)) {
      items.push({ ...base, value: "", origin: null, status: "open", reason: "Open question: draft an answer from your CV and this job, then make it yours", undoable: false, limit: answerLimit(f) });
    } else if (!f.currentValue && isLegalStatement(f)) {
      items.push({ ...base, value: "", origin: null, status: "needs", reason: "A statement for you to agree to: read it, then decide yourself", undoable: false });
    } else if (!f.currentValue && f.widget?.autoChoose === false) {
      items.push({ ...base, value: "", origin: null, status: "needs", reason: "Choose this one yourself: this kind of list isn't supported yet", undoable: false });
    } else if (!f.currentValue && f.unread && !f.block?.extra) {
      items.push({ ...base, value: "", origin: null, status: "needs", reason: `Couldn't fill: ${f.unread}`, undoable: false });
    } else if (f.required && !f.currentValue) {
      items.push({ ...base, value: "", origin: null, status: "needs", reason: "Required, and not in your CV or answers", undoable: false });
    }
  }
  for (const b of extraBlocks) {
    const what = b.kind === "experience" ? "roles" : "education entries";
    items.push({ fieldId: b.fieldId, label: b.label, section: b.label, value: "", origin: null, status: "check", reason: `Extra block: your CV has fewer ${what}. Left as it is; delete it if it isn't yours.`, required: false, undoable: false });
  }
  return items.sort((x, y) => ORDER[x.status] - ORDER[y.status] || Number(!!y.eligibility) - Number(!!x.eligibility));
}

/** Undo state for the most recent fill in this frame. */
interface FillSession {
  doc: Document;
  fields: Map<string, FieldDescriptor>;
  snapshots: Record<string, Snapshot>;
  targets: Map<string, HTMLElement>;
  /** Fields this extension wrote, in the order it wrote them. */
  written: string[];
  /** What each written or changed field showed once the Fill ended: if it shows something else now, the candidate changed it. */
  after: Map<string, string>;
  /** Fields the page changed when another was filled: never reverted. */
  changed: Set<string>;
  /** Fields the Fill wrote but the page didn't keep, left showing something other than before. */
  lost: Set<string>;
}

let session: FillSession | null = null;

/** What a field shows, comparable over time (a dropdown: what it displays, chosen or typed). */
export function fieldState(f: FieldDescriptor, els: HTMLElement[]): string {
  if (!els.length) return "";
  if (f.kind === "combobox" || f.typeahead) return displayedValue(els[0]);
  if (f.kind === "radio" || f.kind === "checkboxGroup" || f.kind === "checkbox") return JSON.stringify(els.map(isOn));
  if (f.kind === "file") return Array.from((els[0] as HTMLInputElement).files ?? [], (x) => x.name).join("\n");
  return (els[0] as HTMLInputElement).value;
}

/** The same, for what a snapshot recorded before the Fill; null when it can't tell. */
function snapshotState(snap: Snapshot): string | null {
  return snap.kind === "value" ? snap.value : snap.kind === "checked" ? JSON.stringify(snap.checked) : snap.kind === "combobox" ? snap.shown : null;
}

/** Outline every reviewed field and remember how to undo the fill. */
export function startSession(doc: Document, fields: FieldDescriptor[], result: Pick<FillResult, "snapshots" | "targets"> & Partial<Pick<FillResult, "filled" | "changed" | "skipped">>, items: ReviewItem[]) {
  const byId = new Map(fields.map((f) => [f.id, f]));
  const targets = new Map<string, HTMLElement>();
  for (const it of items) {
    const f = byId.get(it.fieldId)!;
    const els = findElements(doc, it.fieldId);
    if (!els.length) continue;
    const target = result.targets[it.fieldId] ?? outlineTarget(f, els);
    markField(target, it.status);
    targets.set(it.fieldId, target);
  }
  const written = (result.filled ?? []).filter((id) => result.snapshots[id] && byId.has(id));
  const changed = new Set((result.changed ?? []).map((c) => c.fieldId).filter((id) => byId.has(id)));
  const now = (id: string) => fieldState(byId.get(id)!, findElements(doc, id));
  // Written, then not kept (never the candidate's: theirs are skipped as touched): what the page shows is still the Fill's doing.
  const notKept = (result.skipped ?? []).filter((x) => (x.reason === NOT_KEPT || x.reason === REPLACED) && byId.has(x.fieldId) && !changed.has(x.fieldId)).map((x) => x.fieldId);
  const lost = new Set(notKept.filter((id) => result.snapshots[id] && snapshotState(result.snapshots[id]) !== null && now(id) !== snapshotState(result.snapshots[id])));
  const after = new Map([...written, ...changed, ...lost].map((id) => [id, now(id)]));
  session = { doc, fields: byId, snapshots: result.snapshots, targets, written, after, changed, lost };
}

/** What a reviewed field shows on the page now; null when it isn't there. */
export function shownNow(fieldId: string): string | null {
  const f = session?.fields.get(fieldId);
  const els = session ? findElements(session.doc, fieldId) : [];
  if (!f || !els.length) return null;
  return f.kind === "file" ? fieldState(f, els) : shownBy(f, els);
}

/** Put a draft into an open-question field. The first insert's snapshot is kept, so undo restores the blank box. */
export function insertDraft(fieldId: string, text: string): boolean {
  if (!session) return false;
  const f = session.fields.get(fieldId);
  const els = findElements(session.doc, fieldId);
  if (!f || !els.length || !(els[0] instanceof session.doc.defaultView!.HTMLTextAreaElement || els[0] instanceof session.doc.defaultView!.HTMLInputElement)) return false;
  session.snapshots[fieldId] ??= snapshotField(f, els);
  setNativeValue(els[0] as HTMLTextAreaElement, text);
  session.written = [...session.written.filter((id) => id !== fieldId), fieldId];
  session.after.set(fieldId, fieldState(f, els));
  const target = session.targets.get(fieldId) ?? outlineTarget(f, els);
  markField(target, "open");
  session.targets.set(fieldId, target);
  return true;
}

/** The page element of a reviewed field (for the inline helper). */
export function sessionElement(fieldId: string): HTMLElement | null {
  return session ? (findElements(session.doc, fieldId)[0] ?? null) : null;
}

/** Fields of the most recent fill in this frame (for capturing the candidate's own answers). */
export function sessionFields(): FieldDescriptor[] {
  return session ? [...session.fields.values()] : [];
}

export function focusField(fieldId: string) {
  if (!session) return;
  const el = findElements(session.doc, fieldId)[0];
  el?.scrollIntoView?.({ block: "center", behavior: "smooth" });
  el?.focus?.({ preventScroll: true });
}

/** One undo at a time: a second waits for the first. */
let queue: Promise<unknown> = Promise.resolve();
function oneAtATime<T>(job: () => Promise<T>): Promise<T> {
  const next = queue.then(job, job);
  queue = next.catch(() => undefined);
  return next;
}

/** A run of its own for undo, so the same rules hold as for choosing: own lists, the candidate's touches, lists closed after. */
async function inRun<T>(doc: Document, job: (run: ChoiceRun) => Promise<T>): Promise<T> {
  const run = startRun(doc);
  try {
    return await job(run);
  } finally {
    await settle(run);
    run.end();
  }
}

/** A field this extension wrote, to put back. */
export interface Written {
  f: FieldDescriptor;
  /** Its elements now. */
  els: () => HTMLElement[];
  snap: Snapshot;
  /** What it showed once written; when it shows something else now, it is the candidate's. */
  after?: string;
}

/** Put one written field back. False when it can't be, or the candidate changed it since. */
export async function undoWritten(w: Written, run: ChoiceRun): Promise<boolean> {
  const els = w.els();
  if (!els.length || (w.after !== undefined && fieldState(w.f, els) !== w.after)) return false;
  return restoreField(w.f, els, w.snap, run);
}

/** Put written fields back one at a time, the last written first; returns those that couldn't be. */
export function undoInOrder(doc: Document, written: Array<Written & { id: string }>): Promise<string[]> {
  return oneAtATime(() =>
    inRun(doc, async (run) => {
      const left: string[] = [];
      for (const w of [...written].reverse()) if (!(await undoWritten(w, run))) left.push(w.id);
      return left;
    }),
  );
}

function writtenOf(s: FillSession, id: string): Written | null {
  const f = s.fields.get(id);
  const snap = s.snapshots[id];
  if (!f || !snap || !s.written.includes(id)) return null;
  return { f, snap, els: () => findElements(s.doc, id), after: s.after.get(id) };
}

/** Undo one written field in the session's run. */
async function undoOne(s: FillSession, id: string, run: ChoiceRun): Promise<boolean> {
  const w = writtenOf(s, id);
  if (!w || !(await undoWritten(w, run))) return false;
  const target = s.targets.get(id);
  if (target) unmarkField(target);
  delete s.snapshots[id];
  s.written = s.written.filter((x) => x !== id);
  return true;
}

/**
 * Undo one field. False when it can't be undone (a dropdown whose widget offers no way back, a
 * field the candidate changed since, a change the page made) or wasn't written.
 */
export function undoField(fieldId: string): Promise<boolean> {
  return oneAtATime(async () => {
    const s = session;
    if (!s || !writtenOf(s, fieldId)) return false;
    return inRun(s.doc, (run) => undoOne(s, fieldId, run));
  });
}

/**
 * Undo everything the last fill wrote, one field at a time, the last written first (State before
 * Country). Returns the ids undo answers for and didn't put back: fields it wrote that couldn't be
 * (the candidate's later edits included), and fields the page changed (never reverted) or didn't
 * keep from the Fill, that the candidate hasn't edited since. A field it never wrote, or one the candidate made theirs, isn't undo's.
 */
export function undoAll(): Promise<string[]> {
  return oneAtATime(async () => {
    const s = session;
    if (!s) return [];
    // Seen before undo runs, so what undo itself makes the page change isn't taken for the candidate.
    const pageOnly = [...s.changed, ...s.lost].filter((id) => fieldState(s.fields.get(id)!, findElements(s.doc, id)) === s.after.get(id));
    const left: string[] = [];
    await inRun(s.doc, async (run) => {
      for (const id of [...s.written].reverse()) if (!(await undoOne(s, id, run))) left.push(id);
    });
    for (const id of pageOnly) if (!left.includes(id)) left.push(id);
    for (const [id, t] of s.targets) if (!left.includes(id)) unmarkField(t);
    return left;
  });
}

export function clearSession() {
  if (session) for (const t of session.targets.values()) unmarkField(t);
  session = null;
}
