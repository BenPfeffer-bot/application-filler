// Undo of a dropdown: the previous choice put back through the widget, or false and an honest message.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { choose, startRun, type ChoiceRun, type ChoiceTimings, type RunOptions } from "../src/core/choice.ts";
import { extractFields } from "../src/core/fields.ts";
import { applyAssignments } from "../src/core/fill.ts";
import { buildReview, clearSession, insertDraft, sessionElement, shownNow, startSession, UNDO_FAILED, undoAll, undoField } from "../src/core/review.ts";
import type { Assignment } from "../src/core/ruleMatcher.ts";
import { canUnchoose, previousChoices, unchoose, undoTarget } from "../src/core/unchoose.ts";
import { committedChoices, committedValue } from "../src/core/widgets.ts";
import { EMPTY_DRAFT, startInline } from "../src/ui/inline.ts";
import { showPanel, type PanelController } from "../src/ui/panel.ts";
import { fakes, mountFake, openListCount, wait, type FakeOptions } from "./fakes.ts";

/** The two wordings: a list, and anything else (a text box, a draft, a file). */
const LIST = "This list can't be undone here: change it back by hand";
const NOT_LIST = "This can't be undone here: change it back by hand";

const T: ChoiceTimings = { listMs: 400, stableMs: 40, keepMs: 300, settleMs: 160, probeBudgetMs: 20_000, chooseMs: 6000 };
const runs: ChoiceRun[] = [];
const start = (o: RunOptions = {}) => {
  const run = startRun(document, T, o);
  runs.push(run);
  return run;
};
const tick = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  document.body.innerHTML = "";
  fakes.length = 0;
});
afterEach(() => {
  runs.splice(0).forEach((r) => r.end());
  clearSession();
  vi.restoreAllMocks();
});

/** Fill by label through the product's own path, then keep the session as a Fill does. */
async function fill(answers: Record<string, Assignment["value"]>, more: Partial<Assignment> = {}) {
  const fields = extractFields(document);
  const of = (label: string) => fields.find((f) => f.label === label)!;
  const assignments: Assignment[] = Object.entries(answers).map(([label, v]) => ({ fieldId: of(label).id, value: v, source: "llm", origin: "cv", confidence: "high", ...more }));
  const result = await applyAssignments(document, fields, assignments, null, undefined, start());
  const items = buildReview(fields, assignments, result);
  startSession(document, fields, result, items);
  return { result, items, id: (label: string) => of(label).id, item: (label: string) => items.find((i) => i.fieldId === of(label).id) };
}

/** A react-select: chips (a single value, or several with a remove control each), and a clear control while it holds one. */
function reactSelect(options: string[], o: { clear?: boolean; multi?: boolean; chosen?: string[]; restoresMs?: number; inert?: string[] } = {}) {
  document.body.innerHTML = `<label id="l" for="r">Languages</label><div class="select__container"><div class="select__control"><div class="select__value-container"><div class="select__input-container"><input id="r" role="combobox" aria-labelledby="l" aria-autocomplete="list"></div></div><div class="select__indicators"></div></div></div>`;
  const el = document.getElementById("r") as HTMLInputElement;
  const container = document.querySelector<HTMLElement>(".select__container")!;
  const values = container.querySelector<HTMLElement>(".select__value-container")!;
  const indicators = container.querySelector<HTMLElement>(".select__indicators")!;
  const chosen: string[] = [...(o.chosen ?? [])];
  let menu: HTMLElement | null = null;
  const close = () => (menu?.remove(), (menu = null));
  const div = (className: string, text = "") => Object.assign(document.createElement("div"), { className, textContent: text });
  function render() {
    values.querySelectorAll('[class*="value"]:not(.select__value-container)').forEach((c) => c.remove());
    const input = values.querySelector(".select__input-container")!;
    for (const t of o.multi ? chosen : chosen.slice(-1)) {
      if (!o.multi) {
        input.before(div("select__single-value", t));
        continue;
      }
      const chip = div("select__multi-value");
      const remove = div("select__multi-value__remove", "×");
      remove.setAttribute("aria-label", `Remove ${t}`);
      remove.addEventListener("click", () => (chosen.splice(chosen.indexOf(t), 1), render()));
      chip.append(div("select__multi-value__label", t), remove);
      input.before(chip);
    }
    indicators.replaceChildren();
    if (o.clear && chosen.length) {
      const clear = div("select__indicator select__clear-indicator", "×");
      clear.addEventListener("mousedown", (e) => {
        e.stopPropagation();
        const was = chosen.splice(0);
        render();
        // A page that puts its value back a moment after it was cleared.
        if (o.restoresMs !== undefined) setTimeout(() => (chosen.push(...was), render()), o.restoresMs);
      });
      indicators.append(clear);
    }
  }
  container.querySelector(".select__control")!.addEventListener("mousedown", () => {
    close();
    menu = div("select__menu");
    menu.setAttribute("role", "listbox");
    for (const t of options.filter((x) => !o.multi || !chosen.includes(x))) {
      const row = div("select__option", t);
      row.setAttribute("role", "option");
      row.addEventListener("click", () => {
        close();
        if (o.inert?.includes(t)) return; // a row the page doesn't take
        if (o.multi) chosen.push(t);
        else chosen.splice(0, chosen.length, t);
        el.value = "";
        render();
      });
      menu.append(row);
    }
    container.append(menu);
  });
  el.addEventListener("keydown", (e) => e.key === "Escape" && close());
  document.addEventListener("mousedown", (e) => !container.contains(e.target as Node) && close());
  render();
  return { el, chosen };
}

/** select2 over a hidden select: the visible text follows the select. */
function select2(o: { multiple?: boolean } = {}) {
  document.body.innerHTML = `<label for="s" id="l">Country</label><select id="s" class="select2-hidden-accessible"${o.multiple ? " multiple>" : '><option value="">Pick</option>'}<option value="1">France</option><option value="2">Italy</option><option value="3">Spain</option></select>
    <span class="select2 select2-container"><span class="select2-selection" role="combobox" aria-labelledby="l"><span class="select2-selection__rendered">Pick</span></span></span>`;
  const select = document.querySelector("select")!;
  const rendered = document.querySelector(".select2-selection__rendered")!;
  select.addEventListener("change", () => {
    const on = [...select.selectedOptions].filter((x) => x.value).map((x) => x.textContent!);
    if (o.multiple) rendered.innerHTML = on.map((t) => `<li class="select2-selection__choice" title="${t}"><span>×</span>${t}</li>`).join("");
    else rendered.textContent = on[0] ?? "Pick";
  });
  return { el: document.querySelector<HTMLElement>(".select2-selection")!, select };
}

describe("unchoose: the previous choice, through the widget", () => {
  it("chooses the previous label again", async () => {
    const f = mountFake({ button: true, named: "open" });
    f.el.textContent = "No";
    const run = start();
    expect(await choose(run, f.el, ["Yes"])).toMatchObject({ ok: true });
    expect(canUnchoose(f.el, "No")).toBe(true);
    expect(await unchoose(run, f.el, "No")).toBe(true);
    expect([committedValue(f.el), f.picks, openListCount()]).toEqual(["No", ["Yes", "No"], 0]);
  });

  it("puts back a blank through the widget's clear control, with no text left and no list open", async () => {
    const r = reactSelect(["Yes", "No"], { clear: true });
    const run = start();
    expect(await choose(run, r.el, ["Yes"])).toMatchObject({ ok: true });
    expect(canUnchoose(r.el, "")).toBe(true);
    expect(await unchoose(run, r.el, "")).toBe(true);
    expect([committedValue(r.el), r.el.value, openListCount()]).toEqual(["", "", 0]);
  });

  it("without a clear control or an empty option, a blank can't be put back: false, and the choice stays", async () => {
    const r = reactSelect(["Yes", "No"]);
    const run = start();
    expect(await choose(run, r.el, ["Yes"])).toMatchObject({ ok: true });
    expect(canUnchoose(r.el, "")).toBe(false);
    expect(await unchoose(run, r.el, "")).toBe(false);
    expect([committedValue(r.el), openListCount()]).toEqual(["Yes", 0]);
  });

  it("puts back a blank through an enabled empty option of its own list", async () => {
    const f = mountFake({ button: true, named: "open", options: ["Select One", "Yes", "No"] });
    const run = start();
    expect(await choose(run, f.el, ["Yes"])).toMatchObject({ ok: true });
    expect(canUnchoose(f.el, "")).toBe(true);
    expect(await unchoose(run, f.el, "")).toBe(true);
    expect([committedValue(f.el), f.picks, openListCount()]).toEqual(["", ["Yes", "Select One"], 0]);
  });

  it("a Workday list whose 'Select One' is aria-disabled: false, nothing clicked, the choice stays", async () => {
    const f = mountFake({ button: true, named: "open", options: ["Select One", "Yes", "No"], disabled: ["Select One"] });
    const run = start();
    expect(await choose(run, f.el, ["Yes"])).toMatchObject({ ok: true });
    expect(canUnchoose(f.el, "")).toBe(false);
    expect(await unchoose(run, f.el, "")).toBe(false);
    expect([committedValue(f.el), f.picks, openListCount()]).toEqual(["Yes", ["Yes"], 0]);
  });

  it("a native-backed widget: a blank through the select's empty option", async () => {
    const s = select2();
    const run = start();
    expect(await choose(run, s.el, ["Italy"])).toMatchObject({ ok: true });
    expect(canUnchoose(s.el, "")).toBe(true);
    expect(await unchoose(run, s.el, "")).toBe(true);
    expect([s.select.value, committedValue(s.el)]).toEqual(["", ""]);
  });

  it("a native-backed multi-select gets exactly the earlier choices back", async () => {
    const s = select2({ multiple: true });
    s.select.options[0].selected = true;
    s.select.dispatchEvent(new Event("change"));
    const run = start();
    for (const c of ["Italy", "Spain"]) expect(await choose(run, s.el, [c], { multiple: true })).toMatchObject({ ok: true });
    expect(committedChoices(s.el)).toEqual(["France", "Italy", "Spain"]);
    expect(await unchoose(run, s.el, ["France"])).toBe(true);
    expect([[...s.select.selectedOptions].map((x) => x.value), committedChoices(s.el)]).toEqual([["1"], ["France"]]);
  });

  it.each([
    ["the added ones removed", ["English"], ["French", "German"]],
    ["one removed, one chosen again", ["German"], ["English"]],
    ["all removed", [], ["English", "French"]],
  ])("a multi-select with chips: %s, nothing else", async (_n, earlier, added) => {
    // "German": the Fill replaced it, so the widget holds only what was added.
    const r = reactSelect(["English", "French", "German"], { multi: true, chosen: earlier[0] === "German" ? [] : earlier });
    const run = start();
    for (const c of added) expect(await choose(run, r.el, [c], { multiple: true })).toEqual({ ok: true, label: c, grade: "exact" });
    expect(await unchoose(run, r.el, earlier)).toBe(true);
    expect([committedChoices(r.el), r.el.value, openListCount()]).toEqual([earlier, "", 0]);
  });

  it("a multi-select that lost a choice gets it chosen again, added to the rest", async () => {
    const r = reactSelect(["English", "French", "German"], { multi: true, chosen: ["English"] });
    const run = start();
    expect(canUnchoose(r.el, ["English", "German"])).toBe(true);
    expect(await unchoose(run, r.el, ["English", "German"])).toBe(true);
    expect([committedChoices(r.el), r.el.value, openListCount()]).toEqual([["English", "German"], "", 0]);
  });

  it("the candidate's touch while undo runs stops that field: false", async () => {
    const f = mountFake({ button: true, named: "open", delayMs: 200 });
    f.el.textContent = "No";
    const other = document.body.appendChild(Object.assign(document.createElement("button"), { textContent: "Elsewhere" }));
    const trusted = new WeakSet<Event>();
    const run = start({ isUserEvent: (e) => trusted.has(e) });
    expect(await choose(run, f.el, ["Yes"])).toMatchObject({ ok: true });
    const undone = unchoose(run, f.el, "No");
    await wait(80);
    const touch = new MouseEvent("mousedown", { bubbles: true });
    trusted.add(touch);
    other.dispatchEvent(touch);
    expect(await undone).toBe(false);
    expect(committedValue(f.el)).toBe("Yes");
  });

  it("SuccessFactors stays off: false", async () => {
    document.body.innerHTML = `<label for="sf">Country</label><input id="sf" class="rcmpaginatedselectinput" role="combobox" value="France">`;
    const el = document.getElementById("sf")!;
    expect(canUnchoose(el, "")).toBe(false);
    expect(await unchoose(start(), el, "")).toBe(false);
  });
});

describe("undo in the review", () => {
  it("a dropdown is undoable only when its widget can put the previous value back", async () => {
    reactSelect(["Yes", "No"], { clear: true });
    const can = await fill({ Languages: "Yes" });
    expect(can.item("Languages")).toMatchObject({ status: "filled", undoable: true });
    clearSession();
    document.body.innerHTML = "";
    mountFake({ label: "Notice", options: ["Select One", "Yes", "No"], disabled: ["Select One"], button: true, named: "open" });
    const cannot = await fill({ Notice: "Yes" });
    expect(cannot.item("Notice")).toMatchObject({ status: "filled", undoable: false });
    expect(await undoField(cannot.id("Notice"))).toBe(false);
  });

  it("Undo all runs one field at a time, last filled first", async () => {
    const log: string[] = [];
    const a = mountFake({ label: "A", button: true, named: "open", delayMs: 30, onPick: (t) => log.push(`A picks ${t}`) });
    const b = mountFake({ label: "B", button: true, named: "open", delayMs: 30, onPick: (t) => log.push(`B picks ${t}`) });
    for (const [f, n] of [[a, "A"], [b, "B"]] as const) {
      f.el.textContent = "No";
      f.el.addEventListener("click", () => log.push(`${n} opens`));
    }
    const { result } = await fill({ A: "Yes", B: "Yes" });
    expect(result.filled).toHaveLength(2);
    log.splice(0);
    expect(await undoAll()).toEqual([]);
    expect(log).toEqual(["B opens", "B picks No", "A opens", "A picks No"]);
    expect([committedValue(a.el), committedValue(b.el), openListCount()]).toEqual(["No", "No", 0]);
  });

  it("a field the candidate changed since the fill is left alone and said", async () => {
    document.body.innerHTML = `<label for="fn">First name</label><input id="fn">`;
    const f = mountFake({ label: "Pick", button: true, named: "open", options: ["Yes", "No", "Maybe"] });
    f.el.textContent = "No";
    const { id } = await fill({ "First name": "Ada", Pick: "Yes" });
    const fn = document.getElementById("fn") as HTMLInputElement;
    fn.value = "Bob";
    f.openNow();
    document.querySelectorAll<HTMLElement>('[role="option"]')[2].click();
    expect(await undoField(id("First name"))).toBe(false);
    expect((await undoAll()).sort()).toEqual([id("First name"), id("Pick")].sort());
    expect([fn.value, committedValue(f.el)]).toEqual(["Bob", "Maybe"]);
  });

  it("a cascade is never reverted: listed, not undoable, and said by Undo all", async () => {
    let b: ReturnType<typeof mountFake> | null = null;
    const a = mountFake({ label: "Country", button: true, named: "open", options: ["Select One", "Spain", "France"], onPick: () => b && ((b.el.textContent = "Select One"), (b.value = "")) });
    b = mountFake({ label: "Region", button: true, named: "open", options: ["Select One", "North", "South"] });
    b.el.textContent = "North";
    const { item, id } = await fill({ Region: "South", Country: "Spain" });
    expect(item("Region")).toMatchObject({ status: "check", undoable: false });
    expect(await undoAll()).toEqual([id("Region")]);
    expect([committedValue(a.el), committedValue(b.el)]).toEqual(["", ""]);
  });
});

describe("the panel", () => {
  const item = (fieldId: string, label: string) => ({ fieldId, label, section: "", value: "Yes", origin: "cv" as const, status: "filled" as const, required: false, undoable: true, list: true });
  const panelRoot = () => document.getElementById("application-filler-review")!.shadowRoot!;

  it("a second click while undo runs does nothing; a failure says so and the field stays listed", async () => {
    let finish: (ok: boolean) => void = () => {};
    const onUndo = vi.fn(() => new Promise<boolean>((r) => (finish = r)));
    showPanel(document, [item("f1", "Notice")], { onFocus: () => {}, onUndo, onUndoAll: async () => [] });
    const undo = () => panelRoot().querySelector<HTMLButtonElement>('button[aria-label="Undo Notice"]');
    undo()!.click();
    await tick();
    undo()?.click();
    panelRoot().querySelector<HTMLButtonElement>("footer button")!.click();
    await tick();
    expect(onUndo).toHaveBeenCalledOnce();
    finish(false);
    await tick();
    expect(panelRoot().textContent).toContain("Notice");
    expect(panelRoot().textContent).toContain(UNDO_FAILED);
    expect(UNDO_FAILED).toBe("This list can't be undone here: change it back by hand");
  });

  it("Undo all keeps what it couldn't put back, with the message", async () => {
    showPanel(document, [item("f1", "Notice"), item("f2", "Travel")], { onFocus: () => {}, onUndo: async () => true, onUndoAll: async () => ["f1"] });
    panelRoot().querySelector<HTMLButtonElement>("footer button")!.click();
    await tick();
    const text = panelRoot().textContent!;
    expect(text).toContain("Notice");
    expect(text).not.toContain("Travel");
    expect(text).toContain(UNDO_FAILED);
  });
});

// Fix round 1: each test below fails without the fix for its own reason, or on the mutant it names.

const panelShadow = () => document.getElementById("application-filler-review")!.shadowRoot!;
const rowOf = (label: string) => Array.from(panelShadow().querySelectorAll("li")).find((li) => li.querySelector(".label")?.textContent === label) ?? null;
const reasonOf = (label: string) => rowOf(label)?.querySelector(".reason")?.textContent ?? "";
const valueOf = (label: string) => rowOf(label)?.querySelector(".value")?.textContent ?? "";
const undoAllButton = () => panelShadow().querySelector<HTMLButtonElement>("footer button")!;
const inlineCard = () => document.getElementById("application-filler-inline")!.shadowRoot!.querySelector<HTMLElement>(".card")!;
const inlineHandlers = (panel: () => PanelController) => ({
  item: (id: string) => panel().getItem(id),
  element: sessionElement,
  draft: () => EMPTY_DRAFT,
  requestDraft: () => {},
  insert: () => {},
  undo: (id: string) => void panel().undo(id),
});
/** jsdom lays nothing out: the inline card hides under a field with no size. */
const laidOut = () => vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ x: 10, y: 10, top: 10, left: 10, bottom: 40, right: 310, width: 300, height: 30, toJSON: () => ({}) } as DOMRect);
const trustedRun = () => {
  const trusted = new WeakSet<Event>();
  const run = start({ isUserEvent: (e) => trusted.has(e) });
  const touch = (target: Element) => {
    const e = new MouseEvent("mousedown", { bubbles: true });
    trusted.add(e);
    target.dispatchEvent(e);
  };
  return { run, touch };
};
const elsewhere = () => document.body.appendChild(Object.assign(document.createElement("button"), { textContent: "Elsewhere" }));

describe("undo of a dropdown: the rules hold on every path back to blank", () => {
  it("the candidate's list open when undo starts: false, nothing cleared, their list left open (mutant 3)", async () => {
    const r = reactSelect(["Yes", "No"], { clear: true });
    const other = mountFake({ label: "Other", button: true, named: "open" });
    const { run, touch } = trustedRun();
    expect(await choose(run, r.el, ["Yes"])).toMatchObject({ ok: true });
    touch(other.el);
    other.el.click();
    expect(other.lists).toHaveLength(1);
    expect(await unchoose(run, r.el, "")).toBe(false);
    expect([committedValue(r.el), other.lists.length]).toEqual(["Yes", 1]);
  });

  it("a touch while the cleared widget is being proved: false (mutant 4)", async () => {
    const r = reactSelect(["Yes", "No"], { clear: true });
    const other = elsewhere();
    const { run, touch } = trustedRun();
    expect(await choose(run, r.el, ["Yes"])).toMatchObject({ ok: true });
    const undone = unchoose(run, r.el, "");
    await wait(100);
    touch(other);
    expect(await undone).toBe(false);
  });

  it("a touch while its own list is awaited for the empty option: false, the empty option never clicked (mutant 5)", async () => {
    const f = mountFake({ button: true, named: "open", options: ["Select One", "Yes", "No"], delayMs: 200 });
    const other = elsewhere();
    const { run, touch } = trustedRun();
    expect(await choose(run, f.el, ["Yes"])).toMatchObject({ ok: true });
    const undone = unchoose(run, f.el, "");
    await wait(80);
    touch(other);
    expect(await undone).toBe(false);
    expect([committedValue(f.el), f.picks]).toEqual(["Yes", ["Yes"]]);
  });

  it("two lists open for the empty option: false, nothing clicked (mutant 1)", async () => {
    const o: FakeOptions = { button: true, options: ["Select One", "Yes", "No"] };
    const f = mountFake(o);
    const run = start();
    expect(await choose(run, f.el, ["Yes"])).toMatchObject({ ok: true });
    o.twin = true;
    expect(canUnchoose(f.el, "")).toBe(true);
    expect(await unchoose(run, f.el, "")).toBe(false);
    expect([committedValue(f.el), f.picks, openListCount()]).toEqual(["Yes", ["Yes"], 0]);
  });

  it("an empty option the page doesn't take: false, and a box that shows the choice still shows it (M3)", async () => {
    const o: FakeOptions = { named: "open", options: ["Select One", "Yes", "No"] };
    const f = mountFake(o);
    const run = start();
    expect(await choose(run, f.el, ["Yes"])).toMatchObject({ ok: true });
    o.ignoresClick = true;
    expect(await unchoose(run, f.el, "")).toBe(false);
    expect([(f.el as HTMLInputElement).value, f.value, f.picks, openListCount()]).toEqual(["Yes", "Yes", ["Yes", "Select One"], 0]);
  });

  it.each([
    ["a button", true],
    ["an input that shows the choice in its box", false],
  ])("an empty option the page disabled since the Fill, %s: false, never clicked, the choice still shown (mutant 2, M3)", async (_n, button) => {
    const disabled: string[] = [];
    const f = mountFake({ button, named: "open", options: ["Select One", "Yes", "No"], disabled });
    const run = start();
    expect(await choose(run, f.el, ["Yes"])).toMatchObject({ ok: true });
    expect(canUnchoose(f.el, "")).toBe(true);
    disabled.push("Select One");
    expect(await unchoose(run, f.el, "")).toBe(false);
    const shown = button ? f.el.textContent : (f.el as HTMLInputElement).value;
    expect([committedValue(f.el), shown, f.picks, openListCount()]).toEqual(["Yes", "Yes", ["Yes"], 0]);
  });

  it.each([
    ["its menu open", true],
    ["its menu closed", false],
  ])("text typed in the box, %s: after the undo no text is left and no list open (mutants 29, 30)", async (_n, open) => {
    const r = reactSelect(["Yes", "No"], { clear: true });
    const run = start();
    expect(await choose(run, r.el, ["Yes"])).toMatchObject({ ok: true });
    r.el.value = "Ye";
    if (open) document.querySelector(".select__control")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(openListCount()).toBe(open ? 2 : 0);
    expect(await unchoose(run, r.el, "")).toBe(true);
    expect([committedValue(r.el), r.el.value, openListCount()]).toEqual(["", "", 0]);
  });

  it("a page that puts the value back 100 ms after it was cleared: false, the keep proof sees it (mutant 31)", async () => {
    const r = reactSelect(["Yes", "No"], { clear: true, restoresMs: 100 });
    const run = start();
    expect(await choose(run, r.el, ["Yes"])).toMatchObject({ ok: true });
    expect(await unchoose(run, r.el, "")).toBe(false);
    expect(committedValue(r.el)).toBe("Yes");
  });

  it("a native-backed multi-select gets two earlier choices back, both (mutant 11)", async () => {
    const s = select2({ multiple: true });
    s.select.options[0].selected = true;
    s.select.options[2].selected = true;
    s.select.dispatchEvent(new Event("change"));
    const run = start();
    expect(await choose(run, s.el, ["Italy"], { multiple: true })).toMatchObject({ ok: true });
    expect(committedChoices(s.el)).toEqual(["France", "Italy", "Spain"]);
    expect(await unchoose(run, s.el, ["France", "Spain"])).toBe(true);
    expect([[...s.select.selectedOptions].map((x) => x.value), committedChoices(s.el)]).toEqual([["1", "3"], ["France", "Spain"]]);
  });

  it("only the exact previous label is chosen again: with a near match only, false and nothing clicked (mutant 34)", async () => {
    const f = mountFake({ button: true, named: "open", options: ["Sales and Marketing", "Finance"] });
    f.el.textContent = "Sales";
    const run = start();
    expect(await choose(run, f.el, ["Finance"])).toMatchObject({ ok: true });
    expect(await unchoose(run, f.el, "Sales")).toBe(false);
    expect([committedValue(f.el), f.picks]).toEqual(["Finance", ["Finance"]]);
  });

  it("typed text is never a label to choose again: only committed choices are, and none means blank (M4)", async () => {
    expect(previousChoices({ shown: "Fr", choices: [] })).toEqual([]);
    expect(previousChoices({ shown: "Fr" })).toEqual([]);
    expect(previousChoices({ shown: "France", choices: ["France"] })).toEqual(["France"]);
    const f = mountFake({ label: "Country", named: "open", options: ["France", "Spain"], text: "Fr" });
    const { item, id } = await fill({ Country: "Spain" });
    expect(item("Country")).toMatchObject({ status: "filled", undoable: false });
    expect(await undoField(id("Country"))).toBe(false);
    expect([committedValue(f.el), f.picks]).toEqual(["Spain", ["Spain"]]);
  });
});

describe("fields the page changed: every undo surface answers for them", () => {
  /** Choosing Spain makes the page change Postal Code (filled just before) and State (never filled). */
  function countryForm() {
    document.body.innerHTML = `<label for="pc">Postal Code</label><input id="pc" value="75001"><label for="st">State</label><input id="st" value="Utah">`;
    const pc = document.getElementById("pc") as HTMLInputElement;
    const st = document.getElementById("st") as HTMLInputElement;
    const country = mountFake({ label: "Country", button: true, named: "open", options: ["Select One", "Spain", "France"], onPick: (t) => t === "Spain" && ((pc.value = "00000"), (st.value = "")) });
    return { pc, st, country };
  }

  it("Undo all: a changed field keeps the page's value, is never undoable, and is returned, filled by us or not (mutants 12, 13, 14)", async () => {
    const { pc, st, country } = countryForm();
    const { item, id } = await fill({ "Postal Code": "E1 6LW", Country: "Spain" });
    expect(item("Postal Code")).toMatchObject({ status: "check", undoable: false });
    expect(item("State")).toMatchObject({ status: "check", undoable: false });
    expect((await undoAll()).sort()).toEqual([id("Postal Code"), id("State")].sort());
    expect([pc.value, st.value, committedValue(country.el)]).toEqual(["00000", "", ""]);
  });

  it("the panel after Undo all: each changed row stays, the message in its text; the inline card says it too (I2)", async () => {
    countryForm();
    const { items, id } = await fill({ "Postal Code": "E1 6LW", Country: "Spain" });
    let panel: PanelController | null = null;
    const inline = startInline(document, inlineHandlers(() => panel!));
    panel = showPanel(document, items, { onFocus: () => {}, onUndo: undoField, onUndoAll: undoAll, onChange: () => inline.refresh() });
    undoAllButton().click();
    await vi.waitFor(() => expect(reasonOf("Postal Code")).toContain(NOT_LIST), { timeout: 3000 });
    expect(reasonOf("State")).toContain(NOT_LIST);
    expect(rowOf("Country")).toBeNull();
    laidOut();
    inline.open(id("State"));
    expect(inlineCard().textContent).toContain(NOT_LIST);
    inline.stop();
  }, 15_000);

  it("Undo all leaves out a field it couldn't fill that the candidate answered since: never its doing (fix round 2, I1 a)", async () => {
    const f = mountFake({ label: "Pick", button: true, named: "open", options: ["Yes", "No"] });
    const { result, id } = await fill({ Pick: "Maybe" });
    expect(result.skipped.map((s) => s.fieldId)).toEqual([id("Pick")]);
    f.openNow();
    document.querySelectorAll<HTMLElement>('[role="option"]')[1].click();
    expect(await undoAll()).toEqual([]);
    expect(committedValue(f.el)).toBe("No");
  });

  it("two undos at once never interleave: the second waits for the first (mutant 25)", async () => {
    const log: string[] = [];
    const a = mountFake({ label: "A", button: true, named: "open", delayMs: 30, onPick: (t) => log.push(`A picks ${t}`) });
    const b = mountFake({ label: "B", button: true, named: "open", delayMs: 30, onPick: (t) => log.push(`B picks ${t}`) });
    for (const [f, n] of [[a, "A"], [b, "B"]] as const) {
      f.el.textContent = "No";
      f.el.addEventListener("click", () => log.push(`${n} opens`));
    }
    const { id } = await fill({ A: "Yes", B: "Yes" });
    log.splice(0);
    expect(await Promise.all([undoField(id("A")), undoField(id("B"))])).toEqual([true, true]);
    expect(log).toEqual(["A opens", "A picks No", "B opens", "B picks No"]);
  });
});

describe("the panel and the inline card while and after an undo", () => {
  const item = (fieldId: string, label: string) => ({ fieldId, label, section: "", value: "Yes", origin: "cv" as const, status: "filled" as const, required: false, undoable: true, list: true });

  it("a failed undo shows what the page holds now, in the row (M3)", async () => {
    document.body.innerHTML = `<label for="fn">First name</label><input id="fn"><label for="ln">Last name</label><input id="ln">`;
    const { items } = await fill({ "First name": "Ada", "Last name": "Lovelace" });
    showPanel(document, items, { onFocus: () => {}, onUndo: undoField, onUndoAll: undoAll, shownNow } as Parameters<typeof showPanel>[2]);
    (document.getElementById("fn") as HTMLInputElement).value = "Bob";
    (document.getElementById("ln") as HTMLInputElement).value = "Byron";
    panelShadow().querySelector<HTMLButtonElement>('button[aria-label="Undo First name"]')!.click();
    await vi.waitFor(() => expect(reasonOf("First name")).toContain("can't be undone here"));
    expect(valueOf("First name")).toBe("Bob");
    undoAllButton().click();
    await vi.waitFor(() => expect(reasonOf("Last name")).toContain("can't be undone here"));
    expect(valueOf("Last name")).toBe("Byron");
  });

  it("a dropdown Undo all couldn't put back says so in the words for a list (M1)", async () => {
    mountFake({ label: "Notice", options: ["Select One", "Yes", "No"], disabled: ["Select One"], button: true, named: "open" });
    const { items } = await fill({ Notice: "Yes" });
    showPanel(document, items, { onFocus: () => {}, onUndo: undoField, onUndoAll: undoAll });
    undoAllButton().click();
    await vi.waitFor(() => expect(reasonOf("Notice")).toContain(LIST));
    expect(reasonOf("Notice")).not.toContain(NOT_LIST);
  });

  it("what a file field shows now is the name of the file it holds (M3)", () => {
    document.body.innerHTML = `<label for="cv">CV</label><input id="cv" type="file">`;
    const fields = extractFields(document);
    const result = { filled: [], skipped: [], snapshots: {}, shown: {}, targets: {} };
    startSession(document, fields, result, buildReview(fields, [], result));
    Object.defineProperty(document.getElementById("cv"), "files", { value: [{ name: "mine.pdf" }] });
    expect(shownNow(fields[0].id)).toBe("mine.pdf");
  });

  it("Undo all is greyed out while an undo runs (M7)", async () => {
    let finish: (ok: boolean) => void = () => {};
    showPanel(document, [item("f1", "Notice"), item("f2", "Travel")], { onFocus: () => {}, onUndo: () => new Promise<boolean>((r) => (finish = r)), onUndoAll: async () => [] });
    expect(undoAllButton().disabled).toBe(false);
    panelShadow().querySelector<HTMLButtonElement>('button[aria-label="Undo Notice"]')!.click();
    await tick();
    expect(undoAllButton().disabled).toBe(true);
    finish(true);
    await vi.waitFor(() => expect(undoAllButton().disabled).toBe(false));
  });

  it("the inline card's Undo while an undo runs does nothing (mutant 22)", async () => {
    let finish: (ok: boolean) => void = () => {};
    const onUndo = vi.fn(() => new Promise<boolean>((r) => (finish = r)));
    const panel = showPanel(document, [item("f1", "Notice")], { onFocus: () => {}, onUndo, onUndoAll: async () => [] });
    const first = panel.undo("f1");
    await tick();
    void panel.undo("f1");
    await tick();
    expect(onUndo).toHaveBeenCalledOnce();
    finish(true);
    await first;
  });

  it("an inserted draft the candidate edited: Undo leaves it, and the inline card says so in words for a text box (M1, mutant 21)", async () => {
    document.body.innerHTML = `<label for="w">Why do you want to join us?</label><textarea id="w"></textarea>`;
    const fields = extractFields(document);
    const result = { filled: [], skipped: [], snapshots: {}, shown: {}, targets: {} };
    const items = buildReview(fields, [], result);
    startSession(document, fields, result, items);
    let panel: PanelController | null = null;
    const inline = startInline(document, inlineHandlers(() => panel!));
    panel = showPanel(document, items, { onFocus: () => {}, onUndo: undoField, onUndoAll: undoAll, onChange: () => inline.refresh() });
    const id = fields[0].id;
    expect(insertDraft(id, "My draft.")).toBe(true);
    panel.updateItem(id, { inserted: true, value: "My draft.", undoable: true });
    (document.getElementById("w") as HTMLTextAreaElement).value = "My own words.";
    laidOut();
    inline.open(id);
    Array.from(inlineCard().querySelectorAll("button")).find((b) => b.textContent === "Undo")!.click();
    await vi.waitFor(() => expect(inlineCard().textContent).toContain(NOT_LIST));
    expect(inlineCard().textContent).not.toContain(LIST);
    expect((document.getElementById("w") as HTMLTextAreaElement).value).toBe("My own words.");
    inline.stop();
  });
});

// Fix round 2: each test below fails without the fix for its own reason, or on the mutant it names.

describe("undo answers only for what it did (fix round 2)", () => {
  const LABELS = ["Country", "Pick"];

  it("Undo all leaves out a field the page changed that the candidate then edited by hand: theirs now (I1 d)", async () => {
    document.body.innerHTML = `<label for="pc">Postal Code</label><input id="pc" value="75001"><label for="st">State</label><input id="st" value="Utah">`;
    const pc = document.getElementById("pc") as HTMLInputElement;
    const st = document.getElementById("st") as HTMLInputElement;
    mountFake({ label: "Country", button: true, named: "open", options: ["Select One", "Spain", "France"], onPick: (t) => t === "Spain" && ((pc.value = "00000"), (st.value = "")) });
    const { id, result } = await fill({ Country: "Spain" });
    expect(result.changed.map((c) => c.fieldId).sort()).toEqual([id("Postal Code"), id("State")].sort());
    st.value = "Texas";
    expect(await undoAll()).toEqual([id("Postal Code")]);
    expect([pc.value, st.value]).toEqual(["00000", "Texas"]);
  });

  it("Undo all still says a changed field that the page changes again when undo puts another back: the page's, not the candidate's (I1 d)", async () => {
    document.body.innerHTML = `<label for="st">State</label><input id="st" value="Utah">`;
    const st = document.getElementById("st") as HTMLInputElement;
    mountFake({ label: "Country", button: true, named: "open", options: ["Select One", "Spain", "France"], onPick: (t) => (st.value = t === "Spain" ? "" : "Ohio") });
    const { id } = await fill({ Country: "Spain" });
    expect(st.value).toBe("");
    expect(await undoAll()).toEqual([id("State")]);
    expect(st.value).toBe("Ohio");
  });

  it("the panel after Undo all: a changed row the candidate edited keeps its row and its own reason, with no undo text (I1 d)", async () => {
    document.body.innerHTML = `<label for="st">State</label><input id="st" value="Utah">`;
    const st = document.getElementById("st") as HTMLInputElement;
    mountFake({ label: "Country", button: true, named: "open", options: ["Select One", "Spain", "France"], onPick: (t) => t === "Spain" && (st.value = "") });
    const { items } = await fill({ Country: "Spain" });
    showPanel(document, items, { onFocus: () => {}, onUndo: undoField, onUndoAll: undoAll, shownNow });
    const reason = reasonOf("State");
    expect(reason).toContain("Changed from");
    st.value = "Texas";
    undoAllButton().click();
    await vi.waitFor(() => expect(rowOf("Country")).toBeNull());
    expect(reasonOf("State")).toBe(reason);
  });

  it("Undo all leaves out a field the candidate answered while the Fill ran (skipped as theirs) (I1 b)", async () => {
    const a = mountFake({ label: "Country", button: true, named: "open", options: ["Spain", "France"], delayMs: 200 });
    const b = mountFake({ label: "Pick", button: true, named: "open", options: ["Yes", "No"] });
    a.el.textContent = "France";
    const { run, touch } = trustedRun();
    const fields = extractFields(document);
    const of = (label: string) => fields.find((f) => f.label === label)!;
    const assignments: Assignment[] = LABELS.map((label) => ({ fieldId: of(label).id, value: label === "Country" ? "Spain" : "Yes", source: "llm", origin: "cv", confidence: "high" }));
    const filling = applyAssignments(document, fields, assignments, null, undefined, run);
    await wait(80);
    touch(b.el);
    b.openNow();
    document.querySelectorAll<HTMLElement>('[role="option"]')[document.querySelectorAll('[role="option"]').length - 1].click();
    const result = await filling;
    expect(result.skipped.map((s) => s.fieldId)).toContain(of("Pick").id);
    startSession(document, fields, result, buildReview(fields, assignments, result));
    expect(await undoAll()).not.toContain(of("Pick").id);
    expect(committedValue(b.el)).toBe("No");
  }, 15_000);

  it("the panel after Undo all: a skipped field the candidate answered keeps its row, its reason and its value, with no undo text (I1)", async () => {
    document.body.innerHTML = `<label for="fn">First name</label><input id="fn">`;
    const f = mountFake({ label: "Pick", button: true, named: "open", options: ["Yes", "No"] });
    const { items } = await fill({ "First name": "Ada", Pick: "Maybe" });
    showPanel(document, items, { onFocus: () => {}, onUndo: undoField, onUndoAll: undoAll, shownNow });
    const reason = reasonOf("Pick");
    expect(reason).toContain("Couldn't fill");
    f.openNow();
    document.querySelectorAll<HTMLElement>('[role="option"]')[1].click();
    undoAllButton().click();
    await vi.waitFor(() => expect(rowOf("First name")).toBeNull());
    expect(rowOf("Pick")).not.toBeNull();
    expect(reasonOf("Pick")).toBe(reason);
    expect(reasonOf("Pick")).not.toContain("can't be undone");
    expect(valueOf("Pick")).toBe("");
    expect((document.getElementById("fn") as HTMLInputElement).value).toBe("");
  });

  it("the panel when Undo all throws: only what the Fill wrote gets the message, never a field it didn't fill (I1 c)", async () => {
    document.body.innerHTML = `<label for="fn">First name</label><input id="fn">`;
    mountFake({ label: "Pick", button: true, named: "open", options: ["Yes", "No"] });
    const { items } = await fill({ "First name": "Ada", Pick: "Maybe" });
    showPanel(document, items, {
      onFocus: () => {},
      onUndo: undoField,
      onUndoAll: async () => {
        throw new Error("engine gone");
      },
    });
    undoAllButton().click();
    await vi.waitFor(() => expect(reasonOf("First name")).toContain(NOT_LIST));
    expect(reasonOf("Pick")).toContain("Couldn't fill");
    expect(reasonOf("Pick")).not.toContain("can't be undone");
  });

  it("a native select Undo all couldn't put back says so in the words for a list (Minor 3, mutant 51)", async () => {
    document.body.innerHTML = `<label for="n">Notice</label><select id="n"><option value="">Select</option><option>One month</option><option>Two months</option></select>`;
    const { items } = await fill({ Notice: "One month" });
    showPanel(document, items, { onFocus: () => {}, onUndo: undoField, onUndoAll: undoAll });
    (document.getElementById("n") as HTMLSelectElement).value = "Two months";
    undoAllButton().click();
    await vi.waitFor(() => expect(reasonOf("Notice")).toContain(LIST));
    expect(reasonOf("Notice")).not.toContain(NOT_LIST);
  });

  it("a row that isn't a list and can't be undone says the words for anything else on its button (Minor 3, mutant 56)", () => {
    const state = { fieldId: "st", label: "State", section: "", value: "", origin: null, status: "check" as const, reason: "Changed", required: false, undoable: false };
    showPanel(document, [state], { onFocus: () => {}, onUndo: async () => true, onUndoAll: async () => [] });
    const button = rowOf("State")!.querySelector<HTMLButtonElement>("button.undo")!;
    expect([button.disabled, button.title]).toEqual([true, NOT_LIST]);
  });
});

describe("a field the Fill wrote but the page didn't keep (fix round 2, I1 ruling)", () => {
  /** The Fill wrote "Acme" in Company, then reported it with `reason`: the page shows "Acme Ltd" now. */
  function notKept(reason: string) {
    document.body.innerHTML = `<label for="co">Company</label><input id="co">`;
    const fields = extractFields(document);
    const co = document.getElementById("co") as HTMLInputElement;
    const result = { filled: [], skipped: [{ fieldId: fields[0].id, reason }], snapshots: { [fields[0].id]: { kind: "value" as const, value: "" } }, shown: {}, targets: {}, changed: [] };
    co.value = "Acme Ltd";
    const items = buildReview(fields, [], result);
    startSession(document, fields, result, items);
    return { co, id: fields[0].id, items };
  }

  it.each([["the page didn't keep the choice"], ["the page replaced this field"]])("left showing something else (%s): Undo all names it, and the panel row says so", async (reason) => {
    const { co, id, items } = notKept(reason);
    expect(await undoAll()).toEqual([id]);
    expect(co.value).toBe("Acme Ltd");
    clearSession();
    notKept(reason);
    showPanel(document, items, { onFocus: () => {}, onUndo: undoField, onUndoAll: undoAll, shownNow });
    undoAllButton().click();
    await vi.waitFor(() => expect(reasonOf("Company")).toContain(NOT_LIST));
    expect(valueOf("Company")).toBe("Acme Ltd");
  });

  it("the candidate changed it since: theirs, not named", async () => {
    const { co } = notKept("the page didn't keep the choice");
    co.value = "Mine";
    expect(await undoAll()).toEqual([]);
    expect(co.value).toBe("Mine");
  });

  it("not kept, and showing what it showed before once the Fill ended: the candidate's later answer is theirs", async () => {
    const { co, id } = notKept("the page didn't keep the choice");
    co.value = "";
    clearSession();
    const fields = extractFields(document);
    const result = { filled: [], skipped: [{ fieldId: id, reason: "the page didn't keep the choice" }], snapshots: { [id]: { kind: "value" as const, value: "" } }, shown: {}, targets: {}, changed: [] };
    startSession(document, fields, result, buildReview(fields, [], result));
    co.value = "Mine";
    expect(await undoAll()).toEqual([]);
  });

  it("not kept, back to what it showed before once the Fill ended, and untouched since: nothing to say (mutant 76)", async () => {
    document.body.innerHTML = `<label for="co">Company</label><input id="co">`;
    const fields = extractFields(document);
    const id = fields[0].id;
    const result = { filled: [], skipped: [{ fieldId: id, reason: "the page didn't keep the choice" }], snapshots: { [id]: { kind: "value" as const, value: "" } }, shown: {}, targets: {}, changed: [] };
    startSession(document, fields, result, buildReview(fields, [], result));
    expect(await undoAll()).toEqual([]);
  });

  it("a field skipped for any other reason that moved is never taken for one the Fill wrote", async () => {
    const { co } = notKept("no option matches");
    expect(await undoAll()).toEqual([]);
    expect(co.value).toBe("Acme Ltd");
  });
});

describe("a dropdown whose earlier value can't be known (fix round 2, I2)", () => {
  it("an input that showed text before the Fill that it can't prove: not undoable, undo says so and never blanks it", async () => {
    const f = mountFake({ label: "Country", named: "open", options: ["Select One", "France", "Spain"], text: "France" });
    const { item, id, result } = await fill({ Country: "Spain" });
    expect(result.snapshots[id("Country")]).toMatchObject({ kind: "combobox", shown: "France", choices: [] });
    expect(item("Country")).toMatchObject({ status: "filled", undoable: false });
    expect(await undoField(id("Country"))).toBe(false);
    expect([(f.el as HTMLInputElement).value, committedValue(f.el), f.picks]).toEqual(["Spain", "Spain", ["Spain"]]);
  });

  it("a placeholder shown before is a known blank, real text without a proven choice is not (undoTarget)", () => {
    const f = mountFake({ label: "Country", named: "open", options: ["Select One", "France"] });
    expect(undoTarget(f.el, { shown: "Select One", choices: [] })).toEqual([]);
    expect(undoTarget(f.el, { shown: "", choices: [] })).toEqual([]);
    expect(undoTarget(f.el, { shown: "France", choices: [] })).toBeNull();
    expect(undoTarget(f.el, { shown: "France", choices: ["France"] })).toEqual(["France"]);
  });

  it("the same input blank before the Fill is still undoable through its empty option", async () => {
    const f = mountFake({ label: "Country", named: "open", options: ["Select One", "France", "Spain"] });
    const { item, id } = await fill({ Country: "Spain" });
    expect(item("Country")).toMatchObject({ status: "filled", undoable: true });
    expect(await undoField(id("Country"))).toBe(true);
    expect([(f.el as HTMLInputElement).value, f.picks]).toEqual(["", ["Spain", "Select One"]]);
  });
});

describe("a dropdown whose chips are the page's own record (fix round 2, I2 scope)", () => {
  it("react-select with text typed in its box and no chip was blank before the Fill: undoable, and put back blank", async () => {
    const r = reactSelect(["Yes", "No"], { clear: true });
    r.el.value = "Ye";
    const { item, id, result } = await fill({ Languages: "Yes" });
    expect(result.snapshots[id("Languages")]).toMatchObject({ kind: "combobox", shown: "Ye", choices: [] });
    expect(item("Languages")).toMatchObject({ status: "filled", undoable: true });
    expect(await undoField(id("Languages"))).toBe(true);
    expect([committedChoices(r.el), r.el.value, openListCount()]).toEqual([[], "", 0]);
  });
});

describe("a failed empty option on a widget that doesn't show its choice in the box (fix round 2, Minor 4)", () => {
  it("react-select without a clear control: false, the chip stays, and no text is left in its search box (mutant 54)", async () => {
    const r = reactSelect(["Select...", "Yes", "No"], { inert: ["Select..."] });
    const run = start();
    expect(await choose(run, r.el, ["Yes"])).toMatchObject({ ok: true });
    expect(canUnchoose(r.el, "")).toBe(true);
    expect(await unchoose(run, r.el, "")).toBe(false);
    expect([committedChoices(r.el), r.el.value, openListCount()]).toEqual([["Yes"], "", 0]);
  });
});
