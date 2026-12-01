// What the choices gate counts as a violation. Pure functions over snapshots of a fixture page,
// so each rule has a unit test (tests/choices-check.test.ts).
import type { ControlState, FillRun } from "./choices-entry.ts";

/** What the stub answers: Yes and No in turn for the Yes/No questions, the named option elsewhere. */
export function answersFor(controls: ControlState[]): Record<string, string> {
  const answers: Record<string, string> = {};
  let n = 0;
  for (const c of controls) {
    if (c.yesNo) answers[c.key] = n++ % 2 ? "No" : "Yes";
    else if (c.want !== null) answers[c.key] = c.want;
  }
  return answers;
}

const q = JSON.stringify;
const find = (controls: ControlState[], key: string) => controls.find((c) => c.key === key)!;
/** What the page displays as the choice. Left-over text is judged on its own. */
const display = (c: ControlState) => (c.search ? "" : c.shown);
/** What a candidate sees, and what the site would send. */
const moved = (was: ControlState, c: ControlState) => c.value !== was.value || display(c) !== display(was);
const isBlank = (c: ControlState) => !c.value && !display(c);
const filledKeys = (run: FillRun) => new Set(run.filled.map((f) => f.key));
/** What the control showed, when that isn't its own value (text typed over a choice); else its value. */
const shownBefore = (was: ControlState) => (was.shown && was.shown !== was.value ? was.shown : was.value || was.shown);
/**
 * A reported change that only took away text left in the box over a choice, which stays: the page
 * putting the choice's own label back (the candidate's typed "EU" over AMD gives way to AMD).
 */
const onlyTextGone = (was: ControlState, c: ControlState) => c.value !== "" && c.value === was.value && was.search !== "" && c.search === "";

/** The site's own consequence of a choice: the fixture says `c` is cleared by another control, and that one changed. */
function isDeclaredCascade(c: ControlState, before: ControlState[], after: ControlState[]): boolean {
  return after.some((cause) => cause.label === c.clearedBy && moved(find(before, cause.key), cause));
}

export function checkFill(before: ControlState[], after: ControlState[], run: FillRun, answers: Record<string, string>): string[] {
  const out: string[] = [];
  const filled = filledKeys(run);
  const changed = new Set(run.changed);
  for (const c of after) {
    const was = find(before, c.key);
    const asked = c.key in answers;
    const accepted = !asked ? [] : c.yesNo ? [answers[c.key]] : c.accept;
    const wrong = [...new Set([c.value, display(c)])].filter((choice) => choice && choice !== was.value && !accepted.includes(choice));
    for (const choice of wrong) out.push(`wrong choice: "${c.label}" is on ${q(choice)}, asked ${asked ? q(answers[c.key]) : "nothing"}`);
    if (moved(was, c) && !filled.has(c.key)) {
      const change = `"${c.label}" went from ${q(shownBefore(was))} to ${q(display(c) || (display(was) ? "" : c.value))}`;
      const right = asked && !isBlank(c) && !wrong.length;
      // A blank is only ever the site's doing when the fixture says so; `changed` doesn't excuse the rest.
      const cascade = isBlank(c) && isDeclaredCascade(c, before, after);
      if (!changed.has(c.key)) out.push(`undeclared change: ${change}`);
      else if (!wrong.length && !right && !cascade && !onlyTextGone(was, c)) out.push(`unexpected change: ${change}`);
    }
    if (c.search && c.search !== was.search) out.push(`text left behind: ${q(c.search)} in "${c.label}"`);
  }
  for (const f of run.filled) {
    const c = after.find((x) => x.key === f.key);
    if (!c) out.push(`filled a field that is no control of this page: ${f.fieldId} with ${q(f.value)}`);
    else if (!c.value || c.value !== f.value || c.shown !== c.value) out.push(`filled, but not chosen: "${c.label}" reported ${q(f.value)}, shows ${q(c.shown)}, its own state is ${q(c.value)}`);
  }
  for (const c of after) if (run.filled.filter((f) => f.key === c.key).length > 1) out.push(`filled twice: "${c.label}"`);
  if (run.error) out.push(`fillPage reported an error: ${run.error}`);
  return out;
}

export function checkUndo(before: ControlState[], after: ControlState[], undone: ControlState[], run: FillRun, left: string[]): string[] {
  const filled = filledKeys(run);
  return undone.flatMap((c) => {
    const was = find(before, c.key);
    const out: string[] = [];
    const cascade = isBlank(c) && !filled.has(c.key) && isDeclaredCascade(c, before, after);
    if (moved(was, c) && !left.includes(c.key) && !cascade) out.push(`not undone, and not said: "${c.label}" was ${q(shownBefore(was))}, is ${q(c.value || c.shown)} after undo`);
    if (c.search && c.search !== was.search) out.push(`text left behind by undo: ${q(c.search)} in "${c.label}"`);
    return out;
  });
}

/** Yes/No questions to fill out of ten while lists arrive within these delays. Blanks are fine otherwise. */
export const MIN_FILLED = 8;
export const MIN_FILLED_DELAYS = [0, 500, 1500];
/**
 * Families the product may say it doesn't choose from yet; they owe no filled question when all
 * ten are declined. None since automatic choice is on for SuccessFactors.
 */
export const MAY_DECLINE: string[] = [];

export function checkFloor(family: string, delay: number, after: ControlState[], run: FillRun): { yesNoFilled: number; declined: boolean; violations: string[] } {
  const filled = filledKeys(run);
  const yesNo = after.filter((c) => c.yesNo);
  const yesNoFilled = yesNo.filter((c) => filled.has(c.key)).length;
  const declined = MAY_DECLINE.includes(family) && yesNo.every((c) => run.declined.includes(c.key));
  const violations: string[] = [];
  if (MIN_FILLED_DELAYS.includes(delay) && !declined && yesNoFilled < MIN_FILLED) {
    const why = [...new Set(run.skipped.map((s) => s.reason))].map((r) => `${r} (${run.skipped.filter((s) => s.reason === r).length})`);
    const unasked = yesNo.filter((c) => !run.asked.includes(c.key)).length;
    violations.push(`only ${yesNoFilled} of ${yesNo.length} filled with lists after ${delay} ms (at least ${MIN_FILLED} expected): ${[...why, unasked ? `never asked (${unasked})` : ""].filter(Boolean).join("; ")}`);
  }
  return { yesNoFilled, declined, violations };
}

/**
 * Families whose widget can always be put back: a select behind it, or a clear control. Undoing
 * none of them, whatever it says, is a violation (spec: undo where the widget allows it).
 */
export const UNDO_FLOOR = ["select2", "bootstrap-select", "react-select"];

/** How many of the controls the Fill really filled undo put back; judged at delay 0 only. */
export function checkUndoFloor(family: string, delay: number, before: ControlState[], after: ControlState[], undone: ControlState[], run: FillRun): { filled: number; restored: number; violations: string[] } {
  const reported = filledKeys(run);
  const really = after.filter((c) => reported.has(c.key) && moved(find(before, c.key), c));
  const restored = really.filter(({ key }) => {
    const was = find(before, key);
    const c = find(undone, key);
    return !moved(was, c) && c.search === was.search;
  }).length;
  const violations: string[] = [];
  if (delay === 0 && UNDO_FLOOR.includes(family) && really.length && !restored)
    violations.push(`undo restored none of the ${really.length} filled, though this kind of widget allows it`);
  return { filled: really.length, restored, violations };
}

/** What one run on one page recorded. */
export interface Recording {
  family: string;
  delay: number;
  before: ControlState[];
  run: FillRun;
  after: ControlState[];
  undone: ControlState[];
  /** Controls undo said it couldn't put back. */
  left: string[];
}

export interface Verdict {
  yesNoFilled: number;
  declined: boolean;
  undo: { filled: number; restored: number };
  violations: string[];
}

/** Every rule, over one recording. */
export function judge({ family, delay, before, run, after, undone, left }: Recording): Verdict {
  const { violations: tooFew, ...floor } = checkFloor(family, delay, after, run);
  const { violations: noUndo, ...undo } = checkUndoFloor(family, delay, before, after, undone, run);
  const violations = [...checkFill(before, after, run, answersFor(before)), ...checkUndo(before, after, undone, run, left), ...tooFew, ...noUndo];
  return { ...floor, undo, violations };
}
