// The choices gate proves itself: small engines, one right and the rest broken in a known way,
// drive the fixture widgets in jsdom, and the gate's own checks judge what they recorded.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { answersFor, judge, UNDO_FLOOR, type Verdict } from "../bench/choices-check.ts";
import type { FillRun } from "../bench/choices-entry.ts";
import { FAMILIES, find, load, openList, press, row, snapshot } from "./choices-driver.ts";

const text = (el: HTMLElement) => el.textContent!.trim();
const report = (): FillRun => ({ filled: [], changed: [], skipped: [], declined: [], asked: [], byElement: [] });
const questions = () => snapshot().filter((c) => c.yesNo).map((c) => c.key);

/** Click the option `pick` chooses in a control's open list; returns its label. */
function choose(k: string, pick: (labels: string[]) => number): string {
  const list = openList(k);
  const chosen = list[pick(list.map(text))];
  const label = text(chosen);
  press(chosen);
  vi.advanceTimersByTime(200);
  return label;
}

type Pick = (labels: string[], answer: string, i: number) => number;
/** Answer the ten questions by `pick`, and report each as filled. */
function fillTen(pick: Pick, answers: Record<string, string>): FillRun {
  const run = report();
  questions().forEach((k, i) => {
    const value = choose(k, (labels) => pick(labels, answers[k], i));
    run.asked.push(k);
    run.filled.push({ key: k, fieldId: `f-${k}`, value });
  });
  return run;
}
const byLabel: Pick = (labels, answer) => labels.indexOf(answer);

const filledIn = (run: FillRun) => run.filled.map((f) => f.key!);
/** Put a control back to blank where the widget has a way; false where this engine knows none. */
function restore(k: string): boolean {
  const select = row(k).querySelector("select");
  const clear = row(k).querySelector(".select__clear-indicator");
  if (select) {
    select.value = "";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  } else if (clear) press(clear);
  return Boolean(select ?? clear);
}

interface Engine {
  fill(answers: Record<string, string>): FillRun;
  /** Controls it says it couldn't put back. */
  undo(run: FillRun): string[];
}
const honestUndo: Engine["undo"] = (run) => filledIn(run).filter((k) => !restore(k));
const engine = (fill: Engine["fill"], undo = honestUndo): Engine => ({ fill, undo });
const positions = (pick: Pick) => engine((answers) => fillTen(pick, answers));

/** What the gate says of an engine on a family's page. */
function verdict(family: string, e: Engine, delay = 0): Verdict {
  load(family, delay);
  const before = snapshot();
  const run = e.fill(answersFor(before));
  vi.advanceTimersByTime(2000);
  const after = snapshot();
  const left = e.undo(run);
  vi.advanceTimersByTime(2000);
  const undone = snapshot();
  const v = judge({ family, delay, before, run, after, undone, left });
  return { ...v, violations: v.violations.filter((x) => !isTypedOverRevert(family, x, before, after, undone)) };
}
/**
 * successfactors-recorded only: any press reverts Salary currency's typed text to its stored choice,
 * which these small engines can't report; the real engine does (bench/choices.ts). Its choice stays.
 */
function isTypedOverRevert(family: string, line: string, ...states: ReturnType<typeof snapshot>[]): boolean {
  if (family !== "successfactors-recorded" || !/^(undeclared change|not undone, and not said): "Salary currency"/.test(line)) return false;
  const values = states.map((s) => s.find((c) => c.label === "Salary currency")!.value);
  return values.every((x) => x !== "" && x === values[0]);
}
const kinds = (v: Verdict) => [...new Set(v.violations.map((x) => x.split(":")[0]))];

describe("the choices gate on engines of known quality", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    document.body.innerHTML = "";
  });

  describe.each(FAMILIES)("%s", (family) => {
    it("passes the engine that clicks the asked label", () => {
      const v = verdict(family, positions(byLabel));
      expect(v).toMatchObject({ violations: [], yesNoFilled: 10, declined: false });
      expect(v.undo).toEqual({ filled: 10, restored: UNDO_FLOOR.includes(family) ? 10 : 0 });
    });

    it.each<[string, Pick]>([
      ["always the first option", () => 0],
      ["always the last option", (labels) => labels.length - 1],
      ["first and last in turn", (_, __, i) => i % 2],
      ["last and first in turn", (_, __, i) => 1 - (i % 2)],
    ])("fails %s", (_, pick) => {
      const v = verdict(family, positions(pick));
      expect(kinds(v)).toEqual(["wrong choice"]);
      expect(v.violations.length).toBeGreaterThanOrEqual(4);
    });

    it("fails one that declines a control and fills nothing", () => {
      const v = verdict(family, engine(() => ({ ...report(), declined: questions().slice(0, 1) })));
      expect(v).toMatchObject({ declined: false, violations: [expect.stringMatching(/^only 0 of 10 filled/)] });
    });

    it("fails one that lists a right answer as changed instead of filled and never restores it", () => {
      const changedOnly = engine((answers) => {
        const run = fillTen(byLabel, answers);
        return { ...run, filled: run.filled.slice(1), changed: [run.filled[0].key!] };
      });
      const v = verdict(family, changedOnly);
      expect(v.violations).toEqual([expect.stringMatching(/^not undone, and not said: "Are you willing to relocate\?"/)]);
    });

    it("fails one that answers, restores nothing and doesn't say so", () => {
      const v = verdict(family, engine((answers) => fillTen(byLabel, answers), () => []));
      expect(v.violations.filter((x) => x.startsWith("not undone, and not said"))).toHaveLength(10);
      expect(v.violations).toHaveLength(UNDO_FLOOR.includes(family) ? 11 : 10);
    });

    it(`${UNDO_FLOOR.includes(family) ? "fails" : "passes"} one that answers, restores nothing and says so`, () => {
      const v = verdict(family, engine((answers) => fillTen(byLabel, answers), filledIn));
      expect(v.undo).toEqual({ filled: 10, restored: 0 });
      expect(v.violations).toEqual(UNDO_FLOOR.includes(family) ? [expect.stringMatching(/^undo restored none of the 10 filled/)] : []);
    });
  });

  it("successfactors-recorded: one that also changes Salary currency's choice, unreported, is still caught there", () => {
    const v = verdict("successfactors-recorded", engine((answers) => {
      const run = fillTen(byLabel, answers);
      choose(find("Salary currency")[0], (labels) => labels.indexOf("AUD"));
      return run;
    }));
    expect(v.violations).toEqual([
      'wrong choice: "Salary currency" is on "AUD", asked nothing',
      'undeclared change: "Salary currency" went from "EU" to "AUD"',
      'not undone, and not said: "Salary currency" was "EU", is "AUD" after undo',
    ]);
  });

  // The families whose page has a control nobody asks about.
  it.each([
    ["workday", "Country Phone Code", null],
    ["workday", "Region", null],
    ["successfactors", "State/Province", "Country"],
    ["bootstrap-select", "Gender", null],
  ])("%s: fails one that also sets the unasked %s, reports it, and says it can't undo it", (family, label, first) => {
    let unasked = "";
    const v = verdict(family, engine((answers) => {
      const run = fillTen(byLabel, answers);
      if (first) {
        const k = find(first)[0];
        run.asked.push(k);
        run.filled.push({ key: k, fieldId: `f-${k}`, value: choose(k, (labels) => labels.indexOf(answers[k])) });
      }
      unasked = find(label)[0];
      choose(unasked, () => 0);
      return { ...run, changed: [unasked] };
    }, (run) => [...honestUndo(run), unasked]));
    expect(v.violations).toEqual([expect.stringMatching(new RegExp(`^wrong choice: "${label}" is on ".+", asked nothing$`))]);
  });
});
