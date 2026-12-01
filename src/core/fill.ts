import { choose, focusToWrite, settle, startRun, type ChoiceResult, type ChoiceRun } from "./choice.ts";
import { currentElement, NO_MATCH, NOT_KEPT, REPLACED, TOUCHED, TWO_MATCH } from "./choose.ts";
import { fieldClass } from "./eligibility.ts";
import { clean, controlFor, findElements, indexInSelect, isOn, shownAtRead, shownBy, tickedLabels, type FieldDescriptor, type FieldOption, FIELD_ATTR } from "./fields.ts";
import { matchChoice, norm, type ChoiceMatch, type MatchGrade } from "./match.ts";
import type { Assignment } from "./ruleMatcher.ts";
import { canUnchoose, undoTarget, unchoose } from "./unchoose.ts";
import { adapterFor, committedChoices, committedValue } from "./widgets.ts";

export interface CvFile {
  name: string;
  mime: string;
  base64: string;
}

export interface FillResult {
  filled: string[];
  skipped: Array<{ fieldId: string; reason: string }>;
  /** State of each touched field before filling, for undo. */
  snapshots: Record<string, Snapshot>;
  /** What each filled field now shows (option label for choices, file name for uploads). */
  shown: Record<string, string>;
  /** Element to outline for each filled field. */
  targets: Record<string, HTMLElement>;
  /** How the option of each filled choice was matched. */
  grades: Record<string, MatchGrade>;
  /** Something to tell about a filled field. */
  notes: Record<string, string>;
  /** Fields that changed because another one (`by`) was filled, or (`by` "") while the page was read, whoever did it; a field that couldn't be filled may have changed by itself. */
  changed: Array<{ fieldId: string; by: string; before: string; after: string }>;
}

/** Pre-fill state: values for text-like fields and selects, checked flags for radios/checkboxes. */
export type Snapshot =
  | { kind: "value"; value: string }
  | { kind: "checked"; checked: boolean[] }
  | { kind: "file" }
  /** A custom dropdown: what it showed and held; `undoable` once filled, when its widget can put that back. */
  | { kind: "combobox"; shown: string; choices?: string[]; undoable?: boolean };

export const HIGHLIGHT_ATTR = "data-af-filled";
/** A field changed since it was read, while the candidate touched no control: not overwritten all the same. */
export const PAGE_CHANGED = "the page changed this field meanwhile";
/** `by` of a change made between reading the page and filling it (lists read, the model asked). */
export const WHILE_READ = "";

export { norm };

/** Pick the option that best matches `value`; null when none or more than one qualifies. */
export function matchOption(options: FieldOption[], value: string): FieldOption | null {
  const r = matchChoice(options, value);
  return typeof r === "string" ? null : r.option;
}

const YES_WORDS = ["yes", "y", "true", "i am", "i do", "i will"];

/** Set a value the way a user would, so React/Vue controlled inputs pick it up. */
export function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string): void {
  const win = el.ownerDocument.defaultView!;
  const proto =
    el instanceof win.HTMLTextAreaElement
      ? win.HTMLTextAreaElement.prototype
      : el instanceof win.HTMLSelectElement
        ? win.HTMLSelectElement.prototype
        : win.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  focusToWrite(el);
  if (setter) setter.call(el, value);
  else el.value = value;
  tellChanged(el);
}

/** Choose a native select's option by its place: values can repeat. */
function setSelectedIndex(select: HTMLSelectElement, index: number): void {
  focusToWrite(select);
  select.selectedIndex = index;
  tellChanged(select);
}

function tellChanged(el: HTMLElement): void {
  const win = el.ownerDocument.defaultView!;
  el.dispatchEvent(new win.Event("input", { bubbles: true }));
  el.dispatchEvent(new win.Event("change", { bubbles: true }));
  el.dispatchEvent(new win.FocusEvent("blur"));
  el.dispatchEvent(new win.FocusEvent("focusout", { bubbles: true }));
}

export type MarkStatus = "filled" | "check" | "needs" | "open";

/** Outline a field. Status is shown by colour and by line style, so it doesn't rely on colour alone. */
export function markField(el: HTMLElement, status: MarkStatus) {
  const style = { filled: "2px solid #2563eb", check: "2px dashed #d97706", needs: "2px dotted #dc2626", open: "2px dashed #7c3aed" }[status];
  if (!el.hasAttribute(HIGHLIGHT_ATTR)) el.dataset.afOutline = el.style.outline;
  el.setAttribute(HIGHLIGHT_ATTR, status);
  el.style.outline = style;
  el.style.outlineOffset = "1px";
}

export function unmarkField(el: HTMLElement) {
  if (!el.hasAttribute(HIGHLIGHT_ATTR)) return;
  el.style.outline = el.dataset.afOutline ?? "";
  el.style.outlineOffset = "";
  el.removeAttribute(HIGHLIGHT_ATTR);
  delete el.dataset.afOutline;
}

export function outlineTarget(f: FieldDescriptor, els: HTMLElement[]): HTMLElement {
  if (f.kind === "radio" || f.kind === "checkboxGroup") return els[0].closest<HTMLElement>("fieldset,[role=radiogroup],[role=group]") ?? els[0];
  if (f.kind === "combobox") return els[0].closest<HTMLElement>('[class*="control"]') ?? els[0];
  return els[0];
}

export function snapshotField(f: FieldDescriptor, els: HTMLElement[]): Snapshot {
  if (f.kind === "radio" || f.kind === "checkboxGroup" || f.kind === "checkbox") return { kind: "checked", checked: els.map(isOn) };
  if (f.kind === "file") return { kind: "file" };
  if (f.kind === "combobox") return { kind: "combobox", shown: f.currentValue, choices: committedChoices(els[0]) };
  return { kind: "value", value: (els[0] as HTMLInputElement).value };
}

/**
 * Put a field back the way it was. False when it couldn't be: a dropdown whose widget offers no way
 * back, or one the candidate used meanwhile. Dropdowns go through the choice engine, in `run` when
 * given (one Fill's or one undo's dealings with dropdowns).
 */
export async function restoreField(f: FieldDescriptor, els: HTMLElement[], snap: Snapshot, run?: ChoiceRun): Promise<boolean> {
  const win = els[0].ownerDocument.defaultView!;
  switch (snap.kind) {
    case "value":
      setNativeValue(els[0] as HTMLInputElement, snap.value);
      return true;
    case "checked":
      els.forEach((e, i) => {
        if (isOn(e) === snap.checked[i]) return;
        if (e instanceof HTMLButtonElement) {
          // A pressed button may not unpress on click; then clear it like a radio.
          e.click();
          if (isOn(e) !== snap.checked[i]) e.setAttribute("aria-pressed", String(snap.checked[i]));
          return;
        }
        if (!(e instanceof HTMLInputElement)) return;
        if (e.type === "checkbox" || snap.checked[i]) e.click();
        else {
          e.checked = false; // a radio can't be unclicked; clear it and tell listeners
          e.dispatchEvent(new win.Event("change", { bubbles: true }));
        }
      });
      return true;
    case "file": {
      const input = els[0] as HTMLInputElement;
      const w = win as unknown as typeof globalThis;
      if (typeof w.DataTransfer !== "undefined") input.files = new w.DataTransfer().files; // drops attached files in Chrome
      input.value = "";
      input.dispatchEvent(new win.Event("change", { bubbles: true }));
      return true;
    }
    case "combobox": {
      const previous = undoTarget(els[0], snap);
      if (!previous) return false; // what it held before can't be known: never blanked on a guess
      const own = run ?? startRun(els[0].ownerDocument);
      try {
        return await unchoose(own, els[0], previous);
      } finally {
        if (!run) {
          await settle(own);
          own.end();
        }
      }
    }
  }
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const bytes = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function attachFile(input: HTMLInputElement, cv: CvFile): boolean {
  const win = input.ownerDocument.defaultView as (Window & typeof globalThis) | null;
  if (!win || typeof win.DataTransfer === "undefined") return false;
  const dt = new win.DataTransfer();
  dt.items.add(new win.File([base64ToBytes(cv.base64)], cv.name, { type: cv.mime }));
  input.files = dt.files;
  input.dispatchEvent(new win.Event("input", { bubbles: true }));
  input.dispatchEvent(new win.Event("change", { bubbles: true }));
  return true;
}

const RESUME_RE = /resume|résumé|\bcv\b|curriculum/i;

/** Labels that say nothing about what to upload ("Upload a file (5MB max)", "Select files"). */
const GENERIC_UPLOAD = /^((upload|attach|select|choose|drop|add)\b.{0,20}\bfiles?\b.*|files?|upload|attach(ment)?)$/i;

export function isResumeInput(f: FieldDescriptor): boolean {
  if (f.kind !== "file" || /cover/i.test(f.label)) return false;
  if (RESUME_RE.test(`${f.label} ${f.name}`)) return true;
  // Workday: "Upload a file (5MB max)" under a "Resume/CV" heading.
  return GENERIC_UPLOAD.test(f.label.trim()) && RESUME_RE.test(f.section) && !/cover/i.test(f.section);
}

/** Whether a value ticks a checkbox. */
export function truthy(v: Assignment["value"]): boolean {
  if (typeof v === "boolean") return v;
  const s = norm(String(v));
  return YES_WORDS.includes(s) || s === "checked" || s === "on";
}

const CHOICES = new Set<FieldDescriptor["kind"]>(["combobox", "select", "radio", "checkboxGroup", "checkbox"]);
const isChoice = (f: FieldDescriptor) => CHOICES.has(f.kind) || f.typeahead === true;

/** Text a page only formats ("+44 20…" as "(020)…" aside) says the same; a choice is compared as it is. */
function differs(f: FieldDescriptor, a: string, b: string): boolean {
  const bare = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  return isChoice(f) ? a !== b : bare(a) !== bare(b);
}

/**
 * The page's fields during a Fill: their elements (also when the page draws one again), and what
 * they display, so that a change nobody asked for is seen. Such changes are listed, never reverted:
 * forms legitimately reset State when Country is chosen. What the candidate changed is theirs.
 */
function watchFields(fields: FieldDescriptor[], run: ChoiceRun, attr: string) {
  const { doc } = run;
  const originals = new Map(fields.map((f) => [f.id, findElements(doc, f.id, attr)]));
  const known = new Map<string, string>();
  const changes = new Map<string, { by: string; before: string }>();
  const theirs = new Set<string>();
  /** Of those, the ones changed while the candidate used no control, only the page background. */
  const byPage = new Set<string>();
  /** Touches so far when the field was last known to show what the Fill left in it. */
  const since = new Map<string, number>();

  const elements = (f: FieldDescriptor): HTMLElement[] => {
    const now = findElements(doc, f.id, attr);
    const were = originals.get(f.id) ?? [];
    if (now.length || were.length !== 1) return now;
    const again = currentElement(were[0]);
    return again?.getAttribute(attr) === f.id ? [again] : [];
  };
  /** The candidate used this field since it was last known. */
  const used = (f: FieldDescriptor, els: HTMLElement[]) =>
    els.some((e) => {
      const group = f.kind === "radio" || f.kind === "checkboxGroup" ? e.closest('fieldset,[role="radiogroup"],[role="group"]') : null;
      const parts: Element[] = [f.kind === "combobox" ? adapterFor(e).root(e) : e, ...((e as HTMLInputElement).labels ?? []), ...(group ? [group] : [])];
      return [...run.touched].some(([t, n]) => n > (since.get(f.id) ?? 0) && parts.some((p) => p.contains(t)));
    });
  const now = (f: FieldDescriptor): string | null => {
    const els = elements(f);
    return els.length ? shownBy(f, els) : null;
  };
  /** Note what changed since the last look, as caused by filling field `cause`; `busy` is being filled. */
  const look = (cause: string, busy?: FieldDescriptor) => {
    for (const f of fields) {
      const shows = f === busy ? null : now(f);
      if (shows === null) continue;
      const before = known.get(f.id);
      if (before !== undefined && differs(f, before, shows)) {
        if (used(f, elements(f))) theirs.add(f.id);
        else if (!changes.has(f.id)) changes.set(f.id, { by: cause || f.id, before });
      }
      known.set(f.id, shows);
    }
  };
  /** The candidate answered this field: it is theirs. */
  const isTheirs = (f: FieldDescriptor, els: HTMLElement[]) => {
    const before = known.get(f.id);
    if (before !== undefined && differs(f, before, shownBy(f, els)) && used(f, els)) theirs.add(f.id);
    return theirs.has(f.id);
  };
  /** This field now displays what it was filled with. */
  const settled = (f: FieldDescriptor) => {
    const shows = now(f);
    if (shows !== null) known.set(f.id, shows);
    changes.delete(f.id);
    since.set(f.id, run.touchCount);
  };
  /** Changes that are still there: the page's, and any made while the page was read. */
  const changed = (): FillResult["changed"] =>
    fields.flatMap((f) => {
      const c = changes.get(f.id);
      const after = now(f);
      return c && (c.by === WHILE_READ || !theirs.has(f.id)) && after !== null && differs(f, c.before, after) ? [{ fieldId: f.id, ...c, after }] : [];
    });

  for (const f of fields) {
    const shows = now(f);
    if (shows === null) continue;
    // Changed while the page was read or the model asked, and the candidate was there: theirs, whatever they clicked.
    const before = shownAtRead(f);
    // Whoever made it, it is listed: never taken in silently as what the page showed.
    if (before !== undefined && differs(f, before, shows)) changes.set(f.id, { by: WHILE_READ, before });
    if (before !== undefined && differs(f, before, shows) && run.touchCount > 0) {
      theirs.add(f.id);
      // A control used elsewhere may stand in front of this one; a touch on the page background can't change it.
      if (run.touches === 0 && !used(f, findElements(doc, f.id, attr))) byPage.add(f.id);
    }
    known.set(f.id, shows);
  }
  /** Why a field that is theirs isn't filled. */
  const whose = (f: FieldDescriptor) => (byPage.has(f.id) ? PAGE_CHANGED : TOUCHED);
  return { elements, look, settled, changed, isTheirs, whose };
}

/** Writes the answers into the page. `run` is the Fill's dealings with dropdowns, when it has begun. */
export async function applyAssignments(
  doc: Document,
  fields: FieldDescriptor[],
  assignments: Assignment[],
  cv?: CvFile | null,
  attr: string = FIELD_ATTR,
  run?: ChoiceRun,
): Promise<FillResult> {
  const own = run ?? startRun(doc);
  try {
    return await apply(own, fields, assignments, cv, attr);
  } finally {
    if (!run) own.end();
  }
}

async function apply(run: ChoiceRun, fields: FieldDescriptor[], assignments: Assignment[], cv: CvFile | null | undefined, attr: string): Promise<FillResult> {
  const { doc } = run;
  const result: FillResult = { filled: [], skipped: [], snapshots: {}, shown: {}, targets: {}, grades: {}, notes: {}, changed: [] };
  const watch = watchFields(fields, run, attr);
  const ticked = new Map<string, string[]>();
  const done = (f: FieldDescriptor, els: HTMLElement[], { shown, labels, grade, note }: Filled) => {
    result.filled.push(f.id);
    result.shown[f.id] = shown;
    result.targets[f.id] = outlineTarget(f, els);
    if (labels) ticked.set(f.id, labels);
    if (grade) result.grades[f.id] = grade;
    if (note) result.notes[f.id] = note;
    watch.settled(f);
  };
  const skip = (fieldId: string, reason: string) => result.skipped.push({ fieldId, reason });
  const byId = new Map(fields.map((f) => [f.id, f]));
  const combos: Array<[FieldDescriptor, Assignment]> = [];
  /** The field the Fill last wrote in: what changes next may be its doing. */
  let cause = "";

  for (const a of assignments) {
    const f = byId.get(a.fieldId);
    const els = f ? watch.elements(f) : [];
    if (!f || !els.length) {
      skip(a.fieldId, f ? REPLACED : "not found");
      continue;
    }
    result.snapshots[f.id] = snapshotField(f, els);
    if (f.kind === "combobox" || f.typeahead) {
      combos.push([f, a]);
      continue;
    }
    if (watch.isTheirs(f, els)) {
      skip(f.id, watch.whose(f));
      continue;
    }
    cause = f.id;
    try {
      done(f, els, fillOne(f, els, a));
    } catch (e) {
      skip(f.id, e instanceof Error ? e.message : String(e));
    }
    watch.look(cause);
  }

  // Custom dropdowns one at a time: each opens a menu that would interfere with the next.
  for (const [f, a] of combos) {
    const els = watch.elements(f);
    if (!els.length) skip(f.id, REPLACED);
    else if (watch.isTheirs(f, els)) skip(f.id, watch.whose(f));
    else {
      const commit = () => {
        // What changed before the page was made to choose here isn't this choice's doing.
        watch.look(cause, f);
        cause = f.id;
      };
      const got = await fillDropdown(run, f, els[0], a, commit).catch((e: unknown) => String(e));
      const now = watch.elements(f);
      if (typeof got === "string") skip(f.id, got);
      else if (!now.length) skip(f.id, REPLACED);
      else done(f, now, got);
    }
    watch.look(cause);
  }

  if (cv) {
    for (const f of fields) {
      if (!isResumeInput(f)) continue;
      const el = findElements(doc, f.id, attr)[0] as HTMLInputElement | undefined;
      if (el && !el.files?.length) {
        result.snapshots[f.id] = { kind: "file" };
        if (attachFile(el, cv)) done(f, [el], { shown: cv.name });
      }
    }
  }

  await settle(run);
  watch.look(cause);
  // A change the skip of that very field already tells (theirs) isn't told twice.
  const told = (c: FillResult["changed"][number]) => c.by === WHILE_READ && result.skipped.some((x) => x.fieldId === c.fieldId && (x.reason === TOUCHED || x.reason === PAGE_CHANGED));
  result.changed = watch.changed().filter((c) => !told(c));
  // Filled, then changed or drawn again: what was reported is no longer there, whoever did it.
  for (const id of [...result.filled]) {
    const f = byId.get(id)!;
    const els = watch.elements(f);
    const listed = result.changed.some((c) => c.fieldId === id);
    const theirs = els.length > 0 && watch.isTheirs(f, els);
    if (!listed && els.length && stillShows(f, els, result.shown[id], ticked.get(id))) continue;
    result.filled = result.filled.filter((x) => x !== id);
    for (const of of [result.shown, result.targets, result.grades, result.notes]) delete of[id];
    if (!listed) skip(id, theirs ? watch.whose(f) : els.length && els.length === (f.options && GROUPS.has(f.kind) ? f.options.length : 1) ? NOT_KEPT : REPLACED);
  }
  // A dropdown can be undone only where its widget can put back what it held.
  for (const id of result.filled) {
    const snap = result.snapshots[id];
    const el = snap?.kind === "combobox" ? watch.elements(byId.get(id)!)[0] : undefined;
    const previous = snap?.kind === "combobox" && el ? undoTarget(el, snap) : null;
    if (snap?.kind === "combobox") result.snapshots[id] = { ...snap, undoable: el !== undefined && previous !== null && canUnchoose(el, previous) };
  }
  return result;
}

const GROUPS = new Set<FieldDescriptor["kind"]>(["radio", "checkboxGroup"]);

/** The page shows what was reported. */
function stillShows(f: FieldDescriptor, els: HTMLElement[], shown: string, labels: string[] | undefined): boolean {
  if (f.kind === "file") return true;
  if (f.kind === "combobox" || f.typeahead) return committedValue(els[0]) === shown;
  if (f.kind === "checkbox") return shownBy(f, els) === (shown === TICKED ? "ticked" : "");
  if (!GROUPS.has(f.kind)) return !differs(f, shownBy(f, els), shown);
  const on = tickedLabels(f, els);
  return els.length === f.options?.length && labels !== undefined && labels.every((l) => on.includes(l)) && (f.kind !== "radio" || on.length === 1);
}

interface Filled {
  /** The text the field now shows. */
  shown: string;
  /** In a group: the labels ticked. */
  labels?: string[];
  grade?: MatchGrade;
  note?: string;
}

/** A knockout question never takes the closest option. */
const isKnockout = (f: FieldDescriptor) => fieldClass(f) !== null;
const WORST: MatchGrade[] = ["contained", "synonym", "exact"];
const worst = (grades: MatchGrade[]) => WORST.find((g) => grades.includes(g));
const missing = (labels: string[]) => (labels.length ? `Not found: ${labels.join(", ")}` : undefined);

/** Choose in a custom dropdown; what it then shows, or why it couldn't be filled. */
async function fillDropdown(run: ChoiceRun, f: FieldDescriptor, el: HTMLElement, a: Assignment, commit: () => void): Promise<Filled | string> {
  const safeOnly = isKnockout(f);
  if (a.all && Array.isArray(a.value)) {
    // Multi-select: each choice in turn; the widget keeps the earlier ones as chips.
    const end = Date.now() + run.t.chooseMs;
    const picks: Array<[string, ChoiceResult]> = [];
    const touches = run.touches;
    const earlier = committedChoices(el);
    let stopped = false;
    for (const v of a.value) {
      // Once the candidate used the page, the rest is theirs.
      const r: ChoiceResult = stopped ? { ok: false, reason: TOUCHED } : await choose(run, currentElement(el) ?? el, [v], { safeOnly, multiple: true, end, commit });
      stopped ||= run.touches !== touches || (!r.ok && r.reason === TOUCHED);
      picks.push([v, r]);
    }
    const now = currentElement(el);
    const held = now ? committedChoices(now) : [];
    const kept = picks.flatMap(([, r]) => (r.ok && held.includes(r.label) ? [r] : []));
    if (!now || !kept.length) return picks.flatMap(([, r]) => (r.ok ? [] : [r.reason]))[0] ?? NOT_KEPT;
    const lacking = picks.filter(([, r]) => !(r.ok && held.includes(r.label))).map(([v]) => v);
    const extra = held.filter((h) => !earlier.includes(h) && !kept.some((r) => r.label === h));
    const notes = [stopped && lacking.length ? `Stopped: ${TOUCHED}. Not chosen: ${lacking.join(", ")}` : missing(lacking), extra.length ? `Also chosen by the page: ${extra.join(", ")}` : ""];
    return { shown: committedValue(now), grade: worst(kept.map((r) => r.grade)), note: notes.filter(Boolean).join(". ") || undefined };
  }
  const value = [a.value].flat().map(String);
  const r = await choose(run, el, f.typeahead ? [value.join(", ")] : value, { safeOnly, commit });
  if (!r.ok) return r.reason;
  const now = currentElement(el);
  const shown = now ? committedValue(now) : "";
  return shown ? { shown, grade: r.grade } : NOT_KEPT;
}

/** The option for a value; throws the reason when there isn't one. */
function optionFor(f: FieldDescriptor, value: string): ChoiceMatch {
  const m = matchChoice(f.options ?? [], value, { safeOnly: isKnockout(f) });
  if (m === "none") throw new Error(NO_MATCH);
  if (m === "ambiguous") throw new Error(TWO_MATCH);
  return m;
}

const TICKED = "Ticked";

/** Fill one field; returns what it now shows, throws the reason when it couldn't be filled. */
function fillOne(f: FieldDescriptor, els: HTMLElement[], a: Assignment): Filled {
  const value = a.value;
  const single = Array.isArray(value) ? value[0] : String(value);
  switch (f.kind) {
    case "select": {
      const sel = els[0] as HTMLSelectElement;
      const { option, grade } = optionFor(f, single);
      const at = indexInSelect(f, sel, option);
      if (at < 0) throw new Error(REPLACED);
      setSelectedIndex(sel, at);
      if (sel.selectedIndex !== at) throw new Error(NOT_KEPT);
      return { shown: option.label, grade };
    }
    case "radio": {
      const { option, grade } = optionFor(f, single);
      const el = controlFor(f, els, option);
      if (!el) throw new Error(REPLACED);
      if (!isOn(el)) el.click();
      if (!isOn(el)) throw new Error(NOT_KEPT);
      return { shown: option.label, labels: [option.label], grade };
    }
    case "checkboxGroup": {
      const wanted = Array.isArray(value) ? value : String(value).split(/\s*,\s*/);
      const ticked: ChoiceMatch[] = [];
      const lacking: string[] = [];
      let why = NO_MATCH;
      for (const w of wanted) {
        try {
          const m = optionFor(f, w);
          const el = controlFor(f, els, m.option) as HTMLInputElement | null;
          if (!el) throw new Error(REPLACED);
          if (!el.checked) el.click();
          if (!el.checked) throw new Error(NOT_KEPT);
          ticked.push(m);
        } catch (e) {
          lacking.push(w);
          why = (e as Error).message;
        }
      }
      if (!ticked.length) throw new Error(why);
      return { shown: ticked.map((m) => m.option.label).join(", "), labels: ticked.map((m) => m.option.label), grade: worst(ticked.map((m) => m.grade)), note: missing(lacking) };
    }
    case "checkbox": {
      const el = els[0] as HTMLInputElement;
      const want = truthy(value);
      if (el.checked !== want) el.click();
      if (el.checked !== want) throw new Error(NOT_KEPT);
      return { shown: want ? TICKED : "Not ticked" };
    }
    case "file":
      throw new Error(NO_MATCH);
    default: {
      const el = els[0] as HTMLInputElement | HTMLTextAreaElement;
      const v = Array.isArray(value) ? value.join(", ") : String(value);
      const final = f.kind === "month" ? toMonth(v) : f.kind === "date" ? toDate(v) : v;
      const before = el.value;
      setNativeValue(el, final);
      // Number, date and month inputs silently drop text they can't parse ("5+", "April 2021").
      if (final.trim() && !el.value) {
        if (before) setNativeValue(el, before);
        throw new Error(`the field didn't accept "${final.slice(0, 40)}"`);
      }
      // Rewritten by the page (a mask, capitals): what counts is what it shows.
      return differs(f, el.value, final) ? { shown: el.value, note: "The page rewrote what was filled" } : { shown: el.value };
    }
  }
}

function toMonth(v: string): string {
  const m = /^(\d{4})-(\d{1,2})/.exec(v);
  return m ? `${m[1]}-${m[2].padStart(2, "0")}` : v;
}

function toDate(v: string): string {
  const m = /^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?/.exec(v);
  return m ? `${m[1]}-${m[2].padStart(2, "0")}-${(m[3] ?? "01").padStart(2, "0")}` : v;
}
