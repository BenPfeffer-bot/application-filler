import { rememberTally, shouldRemember, type CapturedAnswer, type PromptAnswer, type Remembered, type RememberMode } from "./core/answers.ts";
import { startCapture } from "./core/capture.ts";
import type { CvFile } from "./core/fill.ts";
import type { MatchRequest, MatchResponse } from "./core/llmMatcher.ts";
import { fillPage, type FillPageReport } from "./core/pipeline.ts";
import type { Profile } from "./core/profile.ts";
import { focusField, insertDraft, sessionElement, sessionFields, shownNow, undoAll, undoField } from "./core/review.ts";
import { answerLimit, isOpenQuestion, postingText, type Tone, type Variant } from "./core/drafts.ts";
import { EMPTY_DRAFT, startInline, type DraftView, type InlineController } from "./ui/inline.ts";
import type { SkillCounting, SkillOverride } from "./core/skills.ts";
import { send, type DraftReply } from "./messages.ts";
import { detectWorkdayStep, stepChanged } from "./core/workday.ts";
import { showPanel } from "./ui/panel.ts";

export interface RunPayload {
  profile: Profile;
  extras: PromptAnswer[];
  cv: CvFile | null;
  today: string;
  useLlm: boolean;
  rememberMode: RememberMode;
  neverRemember: string[];
  skills: { counting: SkillCounting; overrides: SkillOverride[] };
}

let stopCapture: (() => void) | null = null;
let stopStepWatch: (() => void) | null = null;
let inline: InlineController | null = null;

const added = (r: FillPageReport) =>
  [
    r.added.experience ? `${r.added.experience} work experience block${r.added.experience > 1 ? "s" : ""}` : "",
    r.added.education ? `${r.added.education} education block${r.added.education > 1 ? "s" : ""}` : "",
  ].filter(Boolean);

async function run(p: RunPayload): Promise<FillPageReport> {
  stopCapture?.();
  stopStepWatch?.();
  inline?.stop();
  inline = null;
  const report = await fillPage(document, {
    profile: p.profile,
    extras: p.extras,
    cv: p.cv,
    today: new Date(p.today),
    skills: p.skills,
    llm: p.useLlm ? { matchFields: (req: MatchRequest) => send<MatchResponse>({ type: "af:match", req }) } : null,
  });
  if (!report.fieldCount) return report;

  let mode = p.rememberMode;
  const never = new Set(p.neverRemember);
  const saved = new Map<string, string>(); // question -> answer already sent from this form
  const tally = rememberTally();
  const remember = (answers: CapturedAnswer[]) =>
    send<Remembered>({ type: "af:rememberAnswers", answers, host: location.host }).then((r) => {
      answers.forEach((a) => saved.set(a.question, a.answer));
      return { total: tally(r), these: rememberTally()(r) };
    });

  const fields = new Map(sessionFields().map((f) => [f.id, f]));
  const openIds = new Set([...fields.values()].filter((f) => isOpenQuestion(f)).map((f) => f.id));

  // Drafts for open questions: written only on request, one at a time per field, never filled silently.
  const drafts = new Map<string, DraftView>();
  const draftOf = (id: string) => drafts.get(id) ?? EMPTY_DRAFT;
  async function requestDraft(id: string, variant: Variant, tone: Tone) {
    const f = fields.get(id);
    const cur = draftOf(id);
    if (!f || cur.phase === "loading") return;
    const previous = cur.text || panel.getItem(id)?.value || undefined;
    drafts.set(id, { ...cur, phase: "loading", tone, error: "" });
    inline?.refresh();
    try {
      const r = await send<DraftReply>({
        type: "af:draft",
        input: { question: f.label || f.placeholder, limit: answerLimit(f), posting: postingText(document), pageTitle: document.title, tone, variant: previous ? variant : "default", previous },
      });
      drafts.set(id, { ...draftOf(id), phase: "ready", text: r.answer, basedOn: r.basedOn, trimmed: r.trimmed });
    } catch (e) {
      drafts.set(id, { ...draftOf(id), phase: "error", error: e instanceof Error ? e.message : String(e) });
    }
    inline?.refresh();
  }

  const panel = showPanel(document, report.items, {
    onFocus: focusField,
    onUndo: undoField,
    onUndoAll: undoAll,
    shownNow,
    onChange: () => inline?.refresh(),
    onDraft(id) {
      focusField(id);
      inline?.open(id);
      if (draftOf(id).phase === "idle") void requestDraft(id, "default", "direct");
    },
    async onRemember(answers, always) {
      if (always) {
        mode = "always";
        await send({ type: "af:saveSettings", rememberMode: "always" });
      }
      return (await remember(answers)).these;
    },
  });
  inline = startInline(document, {
    item: (id) => panel.getItem(id),
    element: sessionElement,
    draft: draftOf,
    requestDraft: (id, variant, tone) => void requestDraft(id, variant, tone),
    insert(id) {
      const text = draftOf(id).text;
      if (text && insertDraft(id, text)) panel.updateItem(id, { inserted: true, value: text, undoable: true, origin: "inferred" });
    },
    undo: (id) => void panel.undo(id),
  });
  panel.setRemember(mode === "ask" ? { mode, pending: [] } : mode === "always" ? { mode, saved: 0 } : { mode });

  // Workday: one Fill per step. Never press Save and Continue; offer to fill the next step instead.
  if (report.step) {
    const s = report.step;
    const extra = added(report);
    panel.setStep({ text: `Step ${s.index} of ${s.total}: ${s.name}.${extra.length ? ` Added ${extra.join(" and ")}.` : ""} When it looks right, click Save and Continue yourself.` });
    const timer = setInterval(() => {
      const now = detectWorkdayStep(document);
      if (!now || !stepChanged(s, now)) return;
      clearInterval(timer);
      panel.setStep({ text: `Now on step ${now.index} of ${now.total}: ${now.name}.`, action: { label: "Fill this step", run: () => void run(p) } });
    }, 1000);
    stopStepWatch = () => clearInterval(timer);
  }

  if (mode !== "never") {
    let timer: ReturnType<typeof setTimeout> | undefined;
    stopCapture = startCapture(document, sessionFields(), (answers) => {
      // Answers to open questions are job-specific essays: never remembered.
      const fresh = [...answers].filter(([id, a]) => !openIds.has(id) && shouldRemember(a, never) && saved.get(a.question) !== a.answer).map(([, a]) => a);
      if (mode === "ask") panel.setRemember({ mode, pending: fresh });
      else if (mode === "always" && fresh.length) {
        clearTimeout(timer); // save as the candidate goes (leaving the page can't be relied on)
        timer = setTimeout(() => void remember(fresh).then((n) => panel.setRemember({ mode: "always", ...n.total })), 300);
      }
    });
  }
  return report;
}

// Chrome injects this file on every Fill; set up once per frame so undo and capture state survive.
const g = globalThis as unknown as { __afRun?: typeof run; __afUndoAll?: typeof undoAll; __afPosting?: () => { title: string; text: string } };
if (!g.__afRun) {
  g.__afRun = run;
  g.__afUndoAll = undoAll;
  // The background asks the top frame for the job posting when the form is in an iframe.
  g.__afPosting = () => ({ title: document.title, text: postingText(document) });
}
