// Runs inside a choices fixture page: the product's Fill with a stub matcher that answers what
// the gate asks for, and its undo. Bundled by bench/choices.ts; uses fillPage and undoAll only.
import { fillPage, type FillPageReport } from "../src/core/pipeline.ts";
import { emptyProfile } from "../src/core/profile.ts";
import { undoAll } from "../src/core/review.ts";

/** One control of a fixture page (window.__state), written by fixtures/forms/lib/choices.js. */
export interface ControlState {
  key: string;
  label: string;
  yesNo: boolean;
  /** The option named for it; null when the stub has no answer. Yes/No questions get theirs from the gate. */
  want: string | null;
  accept: string[];
  cases: string[];
  /** The control (by label) whose choice makes the site clear this one. */
  clearedBy: string | null;
  /** The widget's own state. */
  value: string;
  /** What the page displays. */
  shown: string;
  /** Text left in its box that isn't the choice. */
  search: string;
}

export interface FillRun {
  filled: Array<{ key: string | null; fieldId: string; value: string }>;
  /** Controls the report lists as changed along the way. */
  changed: string[];
  skipped: Array<{ key: string | null; reason: string }>;
  /** Controls whose kind of list the product says it doesn't choose from. */
  declined: string[];
  /** Controls the stub was asked about. */
  asked: string[];
  /** Controls whose field label named no single question, so they were told apart by their place on the page. */
  byElement: string[];
  error?: string;
}

const DECLINED = /this kind of list isn't supported yet/;

type Changed = Array<{ fieldId: string }>;
const pageState = () => (window as unknown as { __state: Record<string, ControlState> }).__state;
/** The gate reads the page before and after; copies, so later changes don't show in them. */
const snapshot = (): ControlState[] => Object.values(pageState()).map((c) => ({ ...c }));

const keys = new Map<string, string>();
/** The control a field id stands for. Remembered, since a widget may be replaced during the Fill. */
function keyOf(fieldId: string): string | null {
  const now = document.querySelector(`[data-af-id="${fieldId}"]`)?.closest<HTMLElement>("[data-fixture]")?.dataset.fixture;
  if (!keys.has(fieldId) && now) keys.set(fieldId, now);
  return keys.get(fieldId) ?? null;
}

/** The fields of a match request, as the model would read them. */
function requested(user: string): Array<{ id: string; label: string }> {
  return JSON.parse(/<fields>\n([\s\S]*)\n<\/fields>/.exec(user)![1]);
}

/** The control a question is about, by its label, as the model would tell; null when it names no single one. */
function controlNamed(label: string): ControlState | null {
  const named = Object.values(pageState()).filter((c) => label === c.label || label.startsWith(`${c.label} `) || label.startsWith(`${c.label}*`));
  return named.length === 1 ? named[0] : null;
}

async function fill(answers: Record<string, string>): Promise<FillRun> {
  const asked: string[] = [];
  const byElement: string[] = [];
  const matchFields = async (req: { user: string }) => ({
    answers: requested(req.user).map((f) => {
      const key = keyOf(f.id);
      const named = controlNamed(f.label);
      if (!named && key) byElement.push(key);
      const control = named ?? (key ? pageState()[key] : null);
      if (control) asked.push(control.key);
      const value = (control && answers[control.key]) ?? null;
      return { fieldId: f.id, value, values: null, origin: "cv" as const, confidence: "high" as const };
    }),
  });
  const report: FillPageReport & { changed?: Changed } = await fillPage(document, { profile: emptyProfile(), extras: [], llm: { matchFields } });
  const shown = new Map(report.items.map((i) => [i.fieldId, i.value]));
  return {
    filled: report.filled.map((fieldId) => ({ fieldId, key: keyOf(fieldId), value: shown.get(fieldId) ?? "" })),
    changed: (report.changed ?? []).map((c) => keyOf(c.fieldId)).filter((k) => k !== null),
    skipped: report.skipped.map((s) => ({ key: keyOf(s.fieldId), reason: s.reason })),
    declined: report.items.filter((i) => DECLINED.test(i.reason ?? "")).map((i) => keyOf(i.fieldId)).filter((k) => k !== null),
    asked,
    byElement,
    error: report.error,
  };
}

/** Undo everything; returns the controls the product says it couldn't put back. */
async function undo(): Promise<string[]> {
  return (await undoAll()).map(keyOf).filter((k) => k !== null);
}

const gate = { snapshot, fill, undo };
export type Gate = typeof gate;
(window as unknown as { __gate: Gate }).__gate = gate;
