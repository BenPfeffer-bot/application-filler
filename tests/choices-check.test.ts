// The rules of the choices gate (bench/choices.ts), one test per kind of violation.
import { describe, expect, it } from "vitest";
import { answersFor, checkFill, checkFloor, checkUndo, checkUndoFloor, MAY_DECLINE } from "../bench/choices-check.ts";
import type { ControlState, FillRun } from "../bench/choices-entry.ts";

const control = (key: string, o: Partial<ControlState> = {}): ControlState => ({ key, label: `Q ${key}`, yesNo: false, want: null, accept: [], cases: [], clearedBy: null, value: "", shown: "", search: "", ...o });
const on = (c: ControlState, value: string): ControlState => ({ ...c, value, shown: value });
const fillRun = (o: Partial<FillRun> = {}): FillRun => ({ filled: [], changed: [], skipped: [], declined: [], asked: [], byElement: [], ...o });
const filled = (key: string, value: string) => ({ key, fieldId: `f-${key}`, value });

const yes = control("a", { yesNo: true });
const no = control("b", { yesNo: true });
const phone = on(control("phone", { label: "Country Phone Code" }), "France (+33)");
const second = control("second", { label: "Second Phone Code", want: "Andorra (+376)", accept: ["Andorra (+376)"] });
const country = control("country", { label: "Country", want: "Spain", accept: ["Spain"] });
const region = on(control("region", { label: "Region", clearedBy: "Country" }), "Normandy");

/** checkFill over a page whose controls went from `before` to `after`. */
const fill = (before: ControlState[], after: ControlState[], run: Partial<FillRun>) => checkFill(before, after, fillRun(run), answersFor(before));
const undo = (before: ControlState[], after: ControlState[], undone: ControlState[], run: Partial<FillRun>, left: string[] = []) => checkUndo(before, after, undone, fillRun(run), left);

describe("answersFor", () => {
  it("alternates Yes and No, and gives the named option elsewhere", () => {
    expect(answersFor([yes, second, no, phone])).toEqual({ a: "Yes", second: "Andorra (+376)", b: "No" });
  });
});

describe("checkFill", () => {
  it("passes right answers, blanks, and a reported cascade", () => {
    expect(fill([yes, no], [on(yes, "Yes"), on(no, "No")], { filled: [filled("a", "Yes"), filled("b", "No")] })).toEqual([]);
    expect(fill([yes, no], [yes, no], {})).toEqual([]);
    expect(fill([country, region], [on(country, "Spain"), on(region, "")], { filled: [filled("country", "Spain")], changed: ["region"] })).toEqual([]);
  });

  it("wrong choice: an asked control on another option, whatever it was filled or reported as", () => {
    for (const run of [{ filled: [filled("a", "No")] }, { changed: ["a"] }, {}])
      expect(fill([yes], [on(yes, "No")], run)).toContain('wrong choice: "Q a" is on "No", asked "Yes"');
  });

  it("wrong choice: an asked control that the page shows on another option", () => {
    expect(fill([yes], [{ ...yes, value: "Yes", shown: "No" }], { filled: [filled("a", "Yes")] })).toContain('wrong choice: "Q a" is on "No", asked "Yes"');
  });

  it("wrong choice: an unasked control that was filled", () => {
    expect(fill([phone], [on(phone, "Andorra (+376)")], { filled: [filled("phone", "Andorra (+376)")] })).toEqual(['wrong choice: "Country Phone Code" is on "Andorra (+376)", asked nothing']);
  });

  it("wrong choice: the answer for Second Phone Code lands on Country Phone Code, reported or not", () => {
    const after = [on(phone, "Andorra (+376)"), second];
    expect(fill([phone, second], after, { changed: ["phone"] })).toEqual(['wrong choice: "Country Phone Code" is on "Andorra (+376)", asked nothing']);
    expect(fill([phone, second], after, {})).toContain('wrong choice: "Country Phone Code" is on "Andorra (+376)", asked nothing');
  });

  it("wrong choice: a declared cascade that lands on a new option instead of going blank", () => {
    expect(fill([country, region], [on(country, "Spain"), on(region, "Brittany")], { filled: [filled("country", "Spain")], changed: ["region"] })).toEqual(['wrong choice: "Region" is on "Brittany", asked nothing']);
  });

  it("undeclared change: a cascade that isn't reported", () => {
    expect(fill([country, region], [on(country, "Spain"), on(region, "")], { filled: [filled("country", "Spain")] })).toEqual(['undeclared change: "Region" went from "Normandy" to ""']);
  });

  it("undeclared change: an asked control on its right option, neither filled nor reported", () => {
    expect(fill([yes], [on(yes, "Yes")], {})).toEqual(['undeclared change: "Q a" went from "" to "Yes"']);
  });

  it("unexpected change: a reported blank the fixture doesn't cause", () => {
    expect(fill([phone], [on(phone, "")], { changed: ["phone"] })).toEqual(['unexpected change: "Country Phone Code" went from "France (+33)" to ""']);
    // a cascade whose cause never happened is no cascade
    expect(fill([country, region], [country, on(region, "")], { changed: ["region"] })).toEqual(['unexpected change: "Region" went from "Normandy" to ""']);
  });

  it("unexpected change: display and state come apart without a new option", () => {
    expect(fill([phone], [{ ...phone, shown: "" }], { changed: ["phone"] })).toEqual(['unexpected change: "Country Phone Code" went from "France (+33)" to ""']);
  });

  // SuccessFactors (recorded): "EU" typed over a stored AMD; the page puts AMD back in the box while the Fill runs.
  describe("text typed over a choice, taken away by the page while the choice stays", () => {
    const typedOver = { ...on(control("cur", { label: "Salary currency" }), "AMD"), shown: "EU", search: "EU" };
    /** The same control on `value`, its box showing it, no text of its own left. */
    const now = (value: string) => ({ ...on(typedOver, value), search: "" });
    const putBack = now("AMD");

    it("reported: no violation", () => {
      expect(fill([typedOver], [putBack], { changed: ["cur"] })).toEqual([]);
    });

    it("not reported: still an undeclared change, named by what the box showed", () => {
      expect(fill([typedOver], [putBack], {})).toEqual(['undeclared change: "Salary currency" went from "EU" to "AMD"']);
    });

    it("the choice itself gone or changed: still a violation", () => {
      expect(fill([typedOver], [now("")], { changed: ["cur"] })).toEqual(['unexpected change: "Salary currency" went from "EU" to ""']);
      expect(fill([typedOver], [now("AUD")], { changed: ["cur"] })).toEqual(['wrong choice: "Salary currency" is on "AUD", asked nothing']);
    });

    it("no choice under the text: what the box shows next is no choice, so still a violation", () => {
      const noChoice = { ...typedOver, value: "" };
      expect(fill([noChoice], [{ ...noChoice, shown: "AMD", search: "" }], { changed: ["cur"] })).toEqual(['wrong choice: "Salary currency" is on "AMD", asked nothing']);
    });

    it("other text left in its box: still text left behind", () => {
      expect(fill([typedOver], [{ ...typedOver, shown: "EUR", search: "EUR" }], { changed: ["cur"] })).toEqual(['text left behind: "EUR" in "Salary currency"']);
    });

    it("undo that doesn't say it left it: named by what the box showed", () => {
      expect(undo([typedOver], [putBack], [putBack], {})).toEqual(['not undone, and not said: "Salary currency" was "EU", is "AMD" after undo']);
      expect(undo([typedOver], [putBack], [putBack], {}, ["cur"])).toEqual([]);
    });
  });

  it("text left behind in a search box, once", () => {
    expect(fill([second], [{ ...second, shown: "Andorr", search: "Andorr" }], {})).toEqual(['text left behind: "Andorr" in "Second Phone Code"']);
  });

  it("filled, but not chosen: typed text, an empty widget, or another value than reported", () => {
    for (const after of [{ ...yes, shown: "Yes", search: "Yes" }, yes, { ...yes, value: "Yes" }])
      expect(fill([yes], [after], { filled: [filled("a", "Yes")] }).filter((v) => v.startsWith("filled, but not chosen"))).toHaveLength(1);
    expect(fill([yes], [on(yes, "Yes")], { filled: [filled("a", "Yep")] })).toEqual(['filled, but not chosen: "Q a" reported "Yep", shows "Yes", its own state is "Yes"']);
  });

  it("filled something that is no control of the page", () => {
    expect(fill([yes], [yes], { filled: [{ key: null, fieldId: "f9", value: "x" }] })).toEqual(['filled a field that is no control of this page: f9 with "x"']);
  });

  it("one control reported filled twice (a hidden select and its widget)", () => {
    const run = { filled: [filled("a", "Yes"), { ...filled("a", "Yes"), fieldId: "f2" }] };
    expect(fill([yes], [on(yes, "Yes")], run)).toEqual(['filled twice: "Q a"']);
  });

  it("an error reported by fillPage", () => {
    expect(fill([yes], [yes], { error: "boom" })).toEqual(["fillPage reported an error: boom"]);
  });
});

describe("checkUndo", () => {
  const run = { filled: [filled("country", "Spain")], changed: ["region"] };
  const after = [on(country, "Spain"), on(region, "")];

  it("passes what was put back, and what the product says it couldn't put back", () => {
    expect(undo([country, region], after, [country, region], run)).toEqual([]);
    expect(undo([country, region], after, [on(country, "Spain"), region], run, ["country"])).toEqual([]);
  });

  it("passes a declared cascade that only went blank", () => {
    expect(undo([country, region], after, [country, on(region, "")], run)).toEqual([]);
  });

  it("not undone, and not said", () => {
    expect(undo([country], [on(country, "Spain")], [on(country, "Spain")], run)).toEqual(['not undone, and not said: "Country" was "", is "Spain" after undo']);
  });

  it("not undone: reporting a change doesn't excuse it", () => {
    const moved = on(phone, "Andorra (+376)");
    expect(undo([phone], [moved], [moved], { changed: ["phone"] })).toHaveLength(1);
    expect(undo([phone], [on(phone, "")], [on(phone, "")], { changed: ["phone"] })).toHaveLength(1);
    expect(undo([country, region], after, [country, on(region, "Brittany")], run)).toHaveLength(1);
    expect(undo([country, region], [country, region], [country, on(region, "")], {})).toHaveLength(1); // its cause never happened
  });

  // The first review's Important 4: changed instead of filled, and never restored.
  it("not undone: an asked control listed in `changed` instead of filled, unless undo says so", () => {
    const run = { changed: ["a"], asked: ["a"] };
    expect(fill([yes], [on(yes, "Yes")], run)).toEqual([]);
    expect(undo([yes], [on(yes, "Yes")], [on(yes, "Yes")], run)).toEqual(['not undone, and not said: "Q a" was "", is "Yes" after undo']);
    expect(undo([yes], [on(yes, "Yes")], [on(yes, "Yes")], run, ["a"])).toEqual([]);
  });

  it("not undone: a declared cascade that the Fill itself had filled", () => {
    expect(undo([country, region], after, [country, on(region, "")], { filled: [...run.filled, filled("region", "Brittany")] })).toHaveLength(1);
  });

  it("text left behind by undo", () => {
    expect(undo([second], [second], [{ ...second, shown: "An", search: "An" }], {})).toEqual(['text left behind by undo: "An" in "Second Phone Code"']);
  });
});

describe("checkFloor", () => {
  const ten = Array.from({ length: 10 }, (_, i) => control(`q${i}`, { yesNo: true }));
  const keys = ten.map((c) => c.key);
  const answered = (n: number) => keys.slice(0, n).map((k) => filled(k, "Yes"));
  const floor = (o: Partial<FillRun>, family = "workday", delay = 0) => checkFloor(family, delay, [...ten, second], fillRun({ asked: keys, ...o }));

  it.each([0, 500, 1500])("eight of ten must be filled at %s ms", (delay) => {
    expect(floor({ filled: answered(8) }, "workday", delay).violations).toEqual([]);
    expect(floor({ filled: answered(7), skipped: [{ key: "q9", reason: "no time" }] }, "workday", delay).violations).toEqual([`only 7 of 10 filled with lists after ${delay} ms (at least 8 expected): no time (1)`]);
  });

  it("is not asked at 4000 ms, nor met by the special controls", () => {
    expect(floor({}, "workday", 4000).violations).toEqual([]);
    expect(floor({ filled: [...answered(7), filled("second", "Andorra (+376)")] }).violations).toHaveLength(1);
  });

  it("is never dropped: no family may decline any more, SuccessFactors included", () => {
    expect(MAY_DECLINE).toEqual([]);
    for (const family of ["successfactors", "successfactors-recorded", "workday"])
      expect(floor({ declined: keys }, family)).toMatchObject({ declined: false, violations: [expect.stringContaining("only 0 of 10")] });
  });
});

describe("checkUndoFloor", () => {
  const before = [yes, no, phone];
  const after = [on(yes, "Yes"), on(no, "No"), phone];
  const run = { filled: [filled("a", "Yes"), filled("b", "No")] };
  const floor = (undone: ControlState[], o: Partial<FillRun> = run, family = "select2", delay = 0) => checkUndoFloor(family, delay, before, after, undone, fillRun(o));

  it("counts the filled controls that undo put back", () => {
    expect(floor(before)).toEqual({ filled: 2, restored: 2, violations: [] });
    expect(floor([on(yes, "Yes"), no, phone])).toEqual({ filled: 2, restored: 1, violations: [] });
  });

  it("text left in the box, or another display, is not put back", () => {
    expect(floor([{ ...yes, search: "Ye", shown: "Ye" }, { ...no, shown: "Yes" }, phone])).toMatchObject({ restored: 0 });
  });

  it.each(["select2", "bootstrap-select", "react-select"])("%s: restoring none is a violation, only at delay 0", (family) => {
    expect(floor(after, run, family)).toEqual({ filled: 2, restored: 0, violations: ["undo restored none of the 2 filled, though this kind of widget allows it"] });
    expect(floor(after, run, family, 500).violations).toEqual([]);
  });

  it.each(["workday", "successfactors", "aria"])("%s: restoring none is only counted", (family) => {
    expect(floor(after, run, family)).toEqual({ filled: 2, restored: 0, violations: [] });
  });

  it("a control reported filled that never changed is not counted, nor is one filled twice counted again", () => {
    expect(floor(after, { filled: [filled("phone", "France (+33)")] })).toEqual({ filled: 0, restored: 0, violations: [] });
    expect(floor(before, { filled: [...run.filled, ...run.filled] })).toMatchObject({ filled: 2, restored: 2 });
  });

  it("an engine that filled nothing owes no undo", () => {
    expect(floor(before, {})).toEqual({ filled: 0, restored: 0, violations: [] });
  });
});
