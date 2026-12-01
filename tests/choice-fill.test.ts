// Choosing in a dropdown: the page's own option, proved to be kept, or a blank with the reason.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { choose, startRun, type ChoiceRun, type ChoiceTimings, type RunOptions } from "../src/core/choice.ts";
import { fillCombobox } from "../src/core/combobox.ts";
import { extractFields, findElements, type FieldDescriptor } from "../src/core/fields.ts";
import { applyAssignments, matchOption } from "../src/core/fill.ts";
import { fillPage } from "../src/core/pipeline.ts";
import { buildReview, clearSession } from "../src/core/review.ts";
import type { Assignment } from "../src/core/ruleMatcher.ts";
import { committedValue, displayedValue } from "../src/core/widgets.ts";
import { fakes, mountFake, openListCount, wait, type Fake, type FakeOptions } from "./fakes.ts";
import { sampleProfile } from "./helpers.ts";

const T: ChoiceTimings = { listMs: 400, stableMs: 40, keepMs: 300, settleMs: 160, probeBudgetMs: 20_000, chooseMs: 6000 };
const runs: ChoiceRun[] = [];
const start = (t: Partial<ChoiceTimings> = {}, o: RunOptions = {}) => {
  const run = startRun(document, { ...T, ...t }, o);
  runs.push(run);
  return run;
};
const value = (f: { el: HTMLElement }) => (f.el as HTMLInputElement).value;
const reason = async (p: ReturnType<typeof choose>) => {
  const r = await p;
  return r.ok ? `chose ${r.label}` : r.reason;
};

beforeEach(() => {
  document.body.innerHTML = "";
  fakes.length = 0;
});
afterEach(() => {
  runs.splice(0).forEach((r) => r.end());
  clearSession();
  vi.restoreAllMocks();
});

/** Extract the page's fields and apply answers given by label. */
async function apply(answers: Record<string, Assignment["value"]>, more: Partial<Assignment> = {}, run = start()) {
  const fields = extractFields(document);
  const of = (label: string) => fields.find((f) => f.label === label)!;
  const assignments: Assignment[] = Object.entries(answers).map(([label, v]) => ({ fieldId: of(label).id, value: v, source: "llm", origin: "cv", confidence: "high", ...more }));
  const result = await applyAssignments(document, fields, assignments, null, undefined, run);
  const items = buildReview(fields, assignments, result);
  const item = (label: string) => items.find((i) => i.fieldId === of(label).id);
  const why = (label: string) => result.skipped.find((s) => s.fieldId === of(label).id)?.reason;
  return { fields, result, items, item, why, id: (label: string) => of(label).id };
}

describe("the right widget, or nothing (problem 1)", () => {
  it.each([
    ["closable", ["escape", "outside"] as const],
    ["stuck open", [] as const],
  ])("another dropdown's open list is never chosen from: %s", async (_n, closes) => {
    const a = mountFake({ label: "A", closes: [...closes] });
    const b = mountFake({ label: "B" });
    a.value = "No";
    (a.el as HTMLInputElement).value = "No";
    const run = start();
    a.openNow();
    const r = await choose(run, b.el, ["Yes"]);
    expect([a.value, value(a), a.picks]).toEqual(["No", "No", []]);
    expect(b.picks).toEqual(r.ok ? ["Yes"] : []);
    expect(value(b)).toBe(r.ok ? "Yes" : "");
    if (!r.ok) expect(r.reason).toBe("another list stayed open");
  });

  it("two lists that could both be its own: nothing is clicked", async () => {
    const f = mountFake({ twin: true });
    expect(await reason(choose(start(), f.el, ["Yes"]))).toBe("more than one list opened");
    expect(f.picks).toEqual([]);
    expect(openListCount()).toBe(0);
  });

  it.each([["named: before", { named: "before" }], ["unnamed", {}], ["a button", { button: true, named: "open" }], ["inside", { inside: true }], ["late", { delayMs: 300 }]] as const)("%s: the option is clicked once and shown", async (_n, o) => {
    const f = mountFake(o);
    expect(await choose(start(), f.el, ["No"])).toEqual({ ok: true, label: "No", grade: "exact" });
    expect(f.picks).toEqual(["No"]);
    expect(committedValue(f.el)).toBe("No");
    expect(openListCount()).toBe(0);
  });

  it("a label that is there twice is two candidates", async () => {
    const f = mountFake({ options: ["France", "Albania", "France"] });
    expect(await reason(choose(start(), f.el, ["France"]))).toBe("two options match");
    expect(f.picks).toEqual([]);
  });

  it("no option matches", async () => {
    const f = mountFake();
    expect(await reason(choose(start(), f.el, ["Maybe"]))).toBe("no option matches");
    expect([f.picks, value(f), openListCount()]).toEqual([[], "", 0]);
  });

  it("a wording that fits two options isn't given up for the next one", async () => {
    const f = mountFake({ options: ["Master of Science", "Master of Arts"] });
    expect(await reason(choose(start(), f.el, ["Master", "Master of Arts"]))).toBe("two options match");
  });

  it("a list that can't be told to be its own: blank", async () => {
    const run = start();
    run.unnamedTimedOut = true;
    const f = mountFake();
    expect(await reason(choose(run, f.el, ["Yes"]))).toBe("can't tell which list is its own");
    expect(f.picks).toEqual([]);
  });

  it("a list that never comes: blank, within the field's time", async () => {
    const f = mountFake({ delayMs: 60_000 });
    const t0 = Date.now();
    expect(await reason(choose(start({ chooseMs: 2000 }), f.el, ["Yes", "Yeah right", "Of course"]))).toBe("its list didn't open");
    expect(Date.now() - t0).toBeLessThan(3500);
    expect(value(f)).toBe("");
  });

  it("one field's time is capped, however long its list may take", async () => {
    const f = mountFake({ delayMs: 60_000, named: "before" });
    const t0 = Date.now();
    expect(await reason(choose(start({ listMs: 15_000, chooseMs: 1800 }), f.el, ["Yes", "Yeah right", "Of course"]))).toBe("its list didn't open");
    expect(Date.now() - t0).toBeLessThan(8000);
  }, 60_000);

  it("time spent choosing isn't reading time, and reading time running out doesn't stop choosing", async () => {
    const run = start({ probeBudgetMs: 0 });
    expect(await reason(choose(run, mountFake().el, ["Yes"]))).toBe("chose Yes");
    expect(run.spentMs).toBe(0);
  });

  it("what is chosen already isn't clicked again", async () => {
    const f = mountFake({ button: true, named: "open" });
    f.el.textContent = "Yes";
    expect(await choose(start(), f.el, ["Yes"])).toEqual({ ok: true, label: "Yes", grade: "exact" });
    expect(f.picks).toEqual([]);
  });
});

describe("typed text is never a choice (I7)", () => {
  /** Workday search prompt: a pill for the choice; the list opens on a click, or only on Enter. */
  function prompt(o: { options?: string[]; ignoresClick?: boolean; enterOnly?: boolean; resultsMs?: number } = {}) {
    const { options = ["Spain", "Sweden", "Portugal"], resultsMs = 30 } = o;
    document.body.innerHTML = `<div><label for="p">Country</label><div data-uxi-widget-type="multiselect" data-automation-id="multiSelectContainer"><input id="p" data-uxi-widget-type="selectinput"><ul role="listbox" data-automation-id="selectedItemList"></ul></div></div>`;
    const el = document.getElementById("p") as HTMLInputElement;
    const state = { el, enters: 0, typed: [] as string[], list: null as HTMLElement | null };
    const close = () => (state.list?.remove(), (state.list = null));
    const show = (q: string) =>
      setTimeout(() => {
        close();
        if (!el.isConnected) return;
        state.list = document.createElement("div");
        state.list.setAttribute("role", "listbox");
        for (const t of options.filter((x) => x.toLowerCase().includes(q.toLowerCase()))) {
          const row = Object.assign(document.createElement("div"), { textContent: t, role: "option" });
          row.style.cssText = "position:absolute;top:0px";
          row.addEventListener("click", () => {
            if (o.ignoresClick) return;
            document.querySelector("ul")!.innerHTML = `<li><div role="option" data-automation-id="selectedItem">${t}</div></li>`;
            el.value = "";
            close();
          });
          state.list.append(row);
        }
        document.body.append(state.list);
      }, resultsMs);
    el.addEventListener("click", () => o.enterOnly || show(""));
    el.addEventListener("input", () => (close(), state.typed.push(el.value)));
    el.addEventListener("keydown", (e) => {
      if (e.key === "Enter") (state.enters++, show(el.value));
      if (e.key === "Escape") close();
    });
    document.addEventListener("mousedown", (e) => e.target !== el && !state.list?.contains(e.target as Node) && close());
    return state;
  }

  it("a Workday search prompt: the pill is the choice", async () => {
    const p = prompt();
    expect(await choose(start(), p.el, ["Portugal"])).toEqual({ ok: true, label: "Portugal", grade: "exact" });
    expect([committedValue(p.el), p.el.value, p.enters]).toEqual(["Portugal", "", 0]);
  });

  it("a prompt that searches on Enter only: Enter once no option shows, never the whole term", async () => {
    const p = prompt({ enterOnly: true });
    expect(await reason(choose(start(), p.el, ["Portugal"]))).toBe("chose Portugal");
    expect(p.enters).toBe(1);
    expect(p.typed).not.toContain("Portugal");
  });

  it("a Workday search prompt that ignores the click: not filled, text cleared", async () => {
    const p = prompt({ ignoresClick: true, enterOnly: true });
    expect(await reason(choose(start(), p.el, ["Portugal"]))).toBe("the page didn't keep the choice");
    expect([committedValue(p.el), p.el.value]).toEqual(["", ""]);
  });

  it("the search list of a prompt is never whole: no closest option from it", async () => {
    const p = prompt({ options: ["Bachelor of Laws", "Doctor"] });
    expect(await reason(choose(start(), p.el, ["Laws"]))).toBe("its list is too long to choose from safely");
    expect(committedValue(p.el)).toBe("");
  });

  it("another term's exact hit doesn't settle it when the first term pointed elsewhere", async () => {
    const p = prompt({ options: ["Licence professionnelle", "Baccalauréat"] });
    expect(await reason(choose(start(), p.el, ["Licence", "Baccalauréat"]))).toBe("two options match");
    expect(committedValue(p.el)).toBe("");
  });

  it("no list ever came: later lists that merely appear prove nothing", async () => {
    const run = start();
    const p = prompt({ enterOnly: true, resultsMs: 60_000 });
    expect(await reason(choose(run, p.el, ["Portugal"]))).toBe("its list didn't open");
    expect([run.unnamedTimedOut, p.el.value]).toEqual([true, ""]);
  });

  it("a prompt that answers 'No Items.' has no late list", async () => {
    const run = start();
    const p = prompt({ enterOnly: true, options: [] });
    p.el.addEventListener("keydown", (e) => e.key === "Enter" && setTimeout(() => p.list!.append(Object.assign(document.createElement("div"), { textContent: "No Items." })), 60));
    new MutationObserver(() => p.list && [...p.list.children].forEach((c) => c.setAttribute("data-automation-id", "promptNoItems"))).observe(document.body, { subtree: true, childList: true });
    expect(await reason(choose(run, p.el, ["Portugal"]))).toBe("no option matches");
    expect(run.unnamedTimedOut).toBe(false);
  });

  it.each([
    ["an aria-autocomplete input", `<label for="c">City</label><input id="c" aria-autocomplete="list">`],
    ["an ARIA combobox", `<label for="c">City</label><input id="c" role="combobox">`],
    ["a react-select", `<label id="l">City</label><div class="select__container"><div class="select__control"><div class="select__single-value"></div><input id="c" role="combobox" aria-labelledby="l"></div></div>`],
  ])("%s that ignores the click: not filled, text cleared", async (_n, html) => {
    document.body.innerHTML = html;
    const el = document.getElementById("c") as HTMLInputElement;
    let list: HTMLElement | null = null;
    el.addEventListener("input", () => {
      list?.remove();
      if (!el.value) return;
      list = Object.assign(document.createElement("ul"), { role: "listbox" });
      list.innerHTML = ["London", "Londonderry"].filter((t) => t.includes(el.value)).map((t) => `<li role="option">${t}</li>`).join("");
      document.body.append(list);
    });
    document.addEventListener("mousedown", (e) => !list?.contains(e.target as Node) && list?.remove());
    expect(await reason(choose(start(), el, ["London"]))).toBe("the page didn't keep the choice");
    expect([el.value, committedValue(el)]).toEqual(["", ""]);
  });

  it.each([["kept typed text", {}], ["kept typed text, named", { named: "before" as const }]])("a widget that keeps typed text without committing: %s", async (_n, o) => {
    const f = mountFake({ search: "only", ignoresClick: true, options: ["London", "Paris"], ...o });
    expect(await reason(choose(start(), f.el, ["London"]))).toBe("the page didn't keep the choice");
    expect([value(f), openListCount()]).toEqual(["", 0]);
  });

  it("an input that completes the text by itself proves nothing", async () => {
    const f = mountFake({ search: "only", ignoresClick: true, options: ["London"] });
    f.el.addEventListener("input", () => value(f) && setTimeout(() => ((f.el as HTMLInputElement).value = "London"), 20));
    expect((await choose(start(), f.el, ["London"])).ok).toBe(false);
    expect(committedValue(f.el)).toBe("");
  });

  it("the query is never the term, and never the label chosen", async () => {
    for (const [term, options] of [["London", ["London", "Paris"]], ["Masters", ["Master", "Doctorate"]], ["Bachelor's degree", ["Bachelor's", "Master's"]]] as const) {
      const f = mountFake({ search: "only", options: [...options] });
      const typed: string[] = [];
      f.el.addEventListener("input", () => typed.push(value(f)));
      expect(await reason(choose(start(), f.el, [term]))).toBe(`chose ${options[0]}`);
      expect(typed.length).toBeGreaterThan(0);
      expect(typed).not.toContain(term);
      expect(typed.at(-1)).not.toBe(options[0]);
      f.box.remove();
    }
  });

  it("a term too short to search with, in a list that only shows on typing: blank", async () => {
    const f = mountFake({ search: "only", options: ["UK", "US"] });
    const typed = vi.fn();
    f.el.addEventListener("input", typed);
    expect(await reason(choose(start(), f.el, ["UK"]))).toBe("its list didn't open");
    expect([f.picks, value(f)]).toEqual([[], ""]);
    expect(typed).not.toHaveBeenCalled();
  });

  it("nothing is typed where the whole list is on show", async () => {
    const f = mountFake({ search: "filter", options: ["London", "Paris"] });
    const typed = vi.fn();
    f.el.addEventListener("input", typed);
    expect(await reason(choose(start(), f.el, ["Paris"]))).toBe("chose Paris");
    expect(typed).not.toHaveBeenCalled();
  });

  it("text the box held from the start is not typed over", async () => {
    const f = mountFake({ text: "HEC", search: "filter", options: ["HEC Paris", "HEC Montréal"], named: "before" });
    expect((await choose(start(), f.el, ["LSE"])).ok).toBe(false);
    expect(value(f)).toBe("HEC");
  });

  it("Enter is only ever pressed in a Workday prompt", async () => {
    const f = mountFake({ search: "only", options: ["Paris"] });
    const keys = vi.fn();
    f.el.addEventListener("keydown", (e) => e.key === "Enter" && keys());
    await choose(start(), f.el, ["Narnia"]);
    expect(keys).not.toHaveBeenCalled();
  });
});

describe("the page must keep the choice", () => {
  it.each([200, 280])("one it drops %s ms after the widget loses the focus is not filled", async (revertsMs) => {
    const f = mountFake({ revertsMs });
    expect(await reason(choose(start(), f.el, ["Yes"]))).toBe("the page didn't keep the choice");
    expect(committedValue(f.el)).toBe("");
    const b = mountFake({ button: true, named: "open", revertsMs });
    expect(await reason(choose(start(), b.el, ["Yes"]))).toBe("the page didn't keep the choice");
  });

  it("a click that shows another option is not filled", async () => {
    const f = mountFake({ button: true, named: "open", onPick: () => (f.el.textContent = "Yes, with conditions") });
    const r = await choose(start(), f.el, ["Yes"]);
    expect(r).toEqual({ ok: false, reason: "the page didn't keep the choice" });
  });

  it.each(["gone", "blank"] as const)("a widget replaced after the click (%s): not filled", async (replaces) => {
    const f = mountFake({ replaces, label: "Country" });
    expect(await reason(choose(start(), f.el, ["Yes"]))).toBe("the page replaced this field");
  });

  it.each([
    ["an input, by id", { named: "before" }],
    ["a button, by id", { button: true, named: "open" }],
  ] as const)("a replacement that shows the choice counts: %s", async (_n, o) => {
    const f = mountFake({ ...o, replaces: "same", label: "Country" });
    const { result, id } = await apply({ Country: "Yes" });
    expect(f.el.isConnected).toBe(false);
    expect(result.filled).toEqual([id("Country")]);
    const now = findElements(document, id("Country"))[0];
    expect([now.isConnected, committedValue(now), result.shown[id("Country")]]).toEqual([true, "Yes", "Yes"]);
  });

  it("so does one that only shares the name", async () => {
    const f = mountFake({ replaces: "same", name: "country", button: true, named: "open" });
    f.el.removeAttribute("id");
    expect(await reason(choose(start(), f.el, ["Yes"]))).toBe("chose Yes");
  });

  it("another question that shares the name and shows the same isn't the replacement", async () => {
    const other = mountFake({ label: "Second", name: "country", button: true, named: "open" });
    other.el.textContent = "Yes";
    const f = mountFake({ label: "First", name: "country", button: true, named: "open", replaces: "gone" });
    [other, f].forEach((x) => x.el.removeAttribute("id"));
    const fields = extractFields(document);
    const id = f.el.getAttribute("data-af-id")!;
    const r = await applyAssignments(document, fields, [{ fieldId: id, value: "Yes", source: "llm" }], null, undefined, start());
    expect([r.filled, r.skipped]).toEqual([[], [{ fieldId: id, reason: "the page replaced this field" }]]);
  });

  it("a choice that fails leaves the earlier one proven", async () => {
    const f = mountFake({ options: ["Yes", "No"] });
    const run = start();
    expect(await reason(choose(run, f.el, ["Yes"]))).toBe("chose Yes");
    f.el.addEventListener("input", () => null);
    const rows = () => f.lists[0]?.querySelectorAll("[role=option]");
    f.el.addEventListener("click", () => rows()?.forEach((r) => r.addEventListener("click", (e) => e.stopImmediatePropagation(), { capture: true })));
    expect((await choose(run, f.el, ["No"])).ok).toBe(false);
    expect([value(f), committedValue(f.el)]).toEqual(["Yes", "Yes"]);
  });

  it("two candidates for the replacement: not filled", async () => {
    const f = mountFake({ replaces: "same", name: "country", button: true, named: "open", onPick: () => document.body.append(Object.assign(document.createElement("button"), { name: "country", textContent: "Yes", ariaHasPopup: "listbox" })) });
    f.el.removeAttribute("id");
    document.addEventListener("click", () => document.querySelectorAll("button[name=country]").forEach((b) => b.setAttribute("aria-haspopup", "listbox")));
    expect((await choose(start(), f.el, ["Yes"])).ok).toBe(false);
  });

  it("an earlier dropdown that a later choice empties isn't reported as filled", async () => {
    const state = mountFake({ label: "State", button: true, named: "open", options: ["Ohio", "Utah"] });
    mountFake({ label: "Country", button: true, named: "open", options: ["USA"], onPick: () => (state.el.textContent = "Select One") });
    const { result, item, id } = await apply({ State: "Utah", Country: "USA" });
    expect(result.filled).toEqual([id("Country")]);
    expect(result.changed).toEqual([{ fieldId: id("State"), by: id("Country"), before: "Utah", after: "" }]);
    expect(item("State")).toMatchObject({ status: "check", value: "", reason: 'Changed from "Utah" to "" when Country was filled' });
  });

  it("every filled dropdown reports what its widget holds", async () => {
    mountFake({ label: "One" });
    mountFake({ label: "Two", button: true, named: "open" });
    mountFake({ label: "Three", search: "only", options: ["London"] });
    const { fields, result } = await apply({ One: "yes", Two: "NO", Three: "london" });
    expect(result.filled).toHaveLength(3);
    for (const f of fields) expect(result.shown[f.id]).toBe(committedValue(findElements(document, f.id)[0]));
    expect(Object.values(result.shown)).toEqual(["Yes", "No", "London"]);
  });

  it("fillCombobox goes through the same engine", async () => {
    const a = mountFake({ label: "A" });
    const b = mountFake({ label: "B" });
    a.openNow();
    expect(await fillCombobox(b.el, "Yes", matchOption)).toBe("Yes");
    expect(a.picks).toEqual([]);
    expect(await fillCombobox(a.el, ["Perhaps"], matchOption)).toBeNull();
  });
});

describe("matching", () => {
  const LONG = { virtualized: true, named: "before", options: ["Accounting", "Law and business", "Physics", "Arts"] } as const satisfies FakeOptions as FakeOptions;

  it("a partial list: the closest option is refused, the exact one taken", async () => {
    expect(await reason(choose(start(), mountFake(LONG).el, ["Law"]))).toBe("its list is too long to choose from safely");
    expect(await choose(start(), mountFake(LONG).el, ["Law and business"])).toEqual({ ok: true, label: "Law and business", grade: "exact" });
  });

  it("a button whose list isn't whole is left blank, even for an exact option", async () => {
    const f = mountFake({ ...LONG, button: true });
    expect(await reason(choose(start(), f.el, ["Accounting"]))).toBe("its list is too long to choose from safely");
    expect(f.picks).toEqual([]);
  });

  it("the closest option is taken from a whole list, and is to check", async () => {
    mountFake({ label: "Level", options: ["Bachelor's or equivalent", "Doctoral"] });
    const { result, item, id } = await apply({ Level: "Bachelor's" });
    expect(result.grades[id("Level")]).toBe("contained");
    expect(item("Level")).toMatchObject({ status: "check", value: "Bachelor's or equivalent", reason: "Closest option: check it" });
  });

  it("an exact option is simply filled", async () => {
    mountFake({ label: "Level", options: ["Bachelor's", "Doctoral"] });
    const { result, item, id } = await apply({ Level: "Doctoral" });
    expect(result.grades[id("Level")]).toBe("exact");
    expect(item("Level")).toMatchObject({ status: "filled", reason: undefined });
  });

  const Q = "Will you require visa sponsorship in the US?";
  const OPTIONS = ["Yes, now", "No"];
  const radios = (kind: string) => `<fieldset><legend>${Q}</legend>${OPTIONS.map((o) => `<label><input type="${kind}" name="q" value="${o}"> ${o}</label>`).join("")}</fieldset>`;
  const select = `<label for="q">${Q}</label><select id="q"><option value="">-</option>${OPTIONS.map((o) => `<option>${o}</option>`).join("")}</select>`;
  const on = () => [...document.querySelectorAll<HTMLInputElement>("input:checked")].map((i) => i.value).join() || (document.querySelector("select")?.value ?? "");

  it.each([["radio", radios("radio")], ["checkbox group", radios("checkbox")], ["native select", select]])("a knockout question never takes the closest option: %s", async (_n, html) => {
    document.body.innerHTML = html;
    const r = await apply({ [Q]: "Yes" });
    expect(r.result.filled).toEqual([]);
    expect(r.why(Q)).toBe("no option matches");
    expect(on()).toBe("");
    document.body.innerHTML = html.replaceAll(Q, "Do you like tea?");
    const other = await apply({ "Do you like tea?": "Yes" });
    expect([on(), other.item("Do you like tea?")?.status]).toEqual(["Yes, now", "check"]);
    document.body.innerHTML = html;
    const exact = await apply({ [Q]: "No" });
    expect([on(), exact.result.filled.length]).toEqual(["No", 1]);
  });

  it("nor does a knockout dropdown", async () => {
    const f = mountFake({ label: Q, options: OPTIONS });
    expect((await apply({ [Q]: "Yes" })).why(Q)).toBe("no option matches");
    expect(f.picks).toEqual([]);
  });

  it("two options that fit: not filled, with that reason, in every kind of control", async () => {
    const html = (kind: string) => `<fieldset><legend>Degree</legend>${["Master of Arts", "Master of Law"].map((o) => `<label><input type="${kind}" name="d" value="${o}"> ${o}</label>`).join("")}</fieldset>`;
    for (const page of [html("radio"), html("checkbox"), `<label for="d">Degree</label><select id="d"><option>Master of Arts</option><option>Master of Law</option></select>`]) {
      document.body.innerHTML = page;
      expect((await apply({ Degree: "Master" })).why("Degree")).toBe("two options match");
    }
  });

  it.each(["radio", "checkbox"])("%s inputs without a value of their own are told apart by their place", async (kind) => {
    document.body.innerHTML = `<fieldset><legend>Colour</legend><label><input type="${kind}" name="c"> Red</label><label><input type="${kind}" name="c"> Blue</label></fieldset>`;
    const { result } = await apply({ Colour: "Blue" });
    expect([...document.querySelectorAll<HTMLInputElement>("input")].map((i) => i.checked)).toEqual([false, true]);
    expect(Object.values(result.shown)).toEqual(["Blue"]);
  });

  it("a checkbox group that has only some of the choices is to check, with the missing ones named", async () => {
    document.body.innerHTML = `<fieldset><legend>Tools</legend>${["Excel", "Python"].map((o) => `<label><input type="checkbox" name="t" value="${o}"> ${o}</label>`).join("")}</fieldset>`;
    const { item } = await apply({ Tools: ["Excel", "Bloomberg"] });
    expect(item("Tools")).toMatchObject({ status: "check", value: "Excel", reason: "Not found: Bloomberg" });
  });

  it("a native select the page puts back isn't filled", async () => {
    document.body.innerHTML = `<label for="s">Size</label><select id="s"><option value="">-</option><option>Big</option></select>`;
    const s = document.querySelector("select")!;
    s.addEventListener("change", () => (s.value = ""));
    expect((await apply({ Size: "Big" })).why("Size")).toBe("the page didn't keep the choice");
  });

  it("a name that joins wordings of one degree is that degree", async () => {
    const f = mountFake({ ...LONG, options: ["Licence / Bachelor", "Master", "Licence professionnelle", "Doctorat"] });
    expect(await choose(start(), f.el, ["Licence", "Bachelor"])).toEqual({ ok: true, label: "Licence / Bachelor", grade: "synonym" });
  });
});

describe("a widget backed by a native select", () => {
  /** select2 (v4): the visible text follows the hidden select, unless `broken`. */
  function select2(o: { broken?: boolean; multiple?: boolean; lateMs?: number; reverts?: boolean } = {}) {
    document.body.innerHTML = `<label for="s" id="l">Country</label><select id="s" class="select2-hidden-accessible"${o.multiple ? " multiple" : '><option value="">Pick</option'}><option value="1">France</option><option value="2">Italy</option><option value="3">Spain</option></select>
      <span class="select2 select2-container"><span class="select2-selection" role="combobox" aria-labelledby="l"><span class="select2-selection__rendered"></span></span></span>`;
    const select = document.querySelector("select")!;
    const rendered = document.querySelector(".select2-selection__rendered")!;
    const changes = vi.fn();
    select.addEventListener("change", () => {
      changes();
      if (o.broken) return;
      setTimeout(() => {
        const on = [...select.selectedOptions].filter((x) => x.value).map((x) => x.textContent!);
        if (o.multiple) rendered.innerHTML = on.map((t) => `<li class="select2-selection__choice" title="${t}"><span>×</span>${t}</li>`).join("");
        else rendered.textContent = on[0] ?? "Pick";
      }, o.lateMs ?? 0);
      if (o.reverts) setTimeout(() => select.value && ((select.value = ""), (rendered.textContent = "Pick")), 200);
    });
    return { el: document.querySelector<HTMLElement>(".select2-selection")!, select, rendered, changes };
  }

  it("sets the hidden select, without opening the widget, and the widget follows", async () => {
    const s = select2({ lateMs: 80 });
    const opened = vi.fn();
    s.el.addEventListener("mousedown", opened);
    expect(await choose(start(), s.el, ["Italy"])).toEqual({ ok: true, label: "Italy", grade: "exact" });
    expect([s.select.value, s.rendered.textContent, committedValue(s.el)]).toEqual(["2", "Italy", "Italy"]);
    expect(opened).not.toHaveBeenCalled();
  });

  it.each([["doesn't follow", { broken: true }], ["drops it", { reverts: true }]])("restored and not filled when the widget %s", async (_n, o) => {
    const s = select2(o);
    expect(await reason(choose(start(), s.el, ["Italy"]))).toBe("the page didn't keep the choice");
    expect([s.select.value, committedValue(s.el)]).toEqual(["", ""]);
    expect(s.changes.mock.calls.length).toBeGreaterThanOrEqual(2); // the page is told it was put back
  });

  it("several choices are added to one another", async () => {
    const s = select2({ multiple: true });
    const { result, id, item } = await apply({ Country: ["Italy", "France", "Narnia"] }, { all: true });
    expect([...s.select.selectedOptions].map((x) => x.value)).toEqual(["1", "2"]);
    expect(result.shown[id("Country")]).toBe("France, Italy");
    expect(item("Country")).toMatchObject({ status: "check", reason: "Not found: Narnia" });
  });

  it("bootstrap-select: the button's text must follow", async () => {
    document.body.innerHTML = `<label>Gender</label><div class="bootstrap-select"><select id="g"><option value="">Select</option><option value="m">Male</option><option value="f">Female</option></select><button type="button" role="combobox" data-id="g" aria-haspopup="listbox" title="Select"><div class="filter-option-inner-inner">Select</div></button></div>`;
    const el = document.querySelector("button")!;
    expect(await reason(choose(start(), el, ["Female"]))).toBe("the page didn't keep the choice");
    const select = document.querySelector("select")!;
    select.addEventListener("change", () => (document.querySelector(".filter-option-inner-inner")!.textContent = select.selectedOptions[0].textContent));
    expect(await reason(choose(start(), el, ["Female"]))).toBe("chose Female");
  });
});

describe("several choices", () => {
  /** A react-select that keeps each choice as a chip. */
  function multi(options: string[], o: { max?: number; chipRole?: boolean } = {}) {
    document.body.innerHTML = `<label id="l">Languages (select all that apply)</label><div class="select__container"><div class="select__control"><div class="select__value-container"><input id="m" role="combobox" aria-labelledby="l"></div></div></div>`;
    const el = document.getElementById("m") as HTMLInputElement;
    const chosen: string[] = [];
    let menu: HTMLElement | null = null;
    const close = () => (menu?.remove(), (menu = null));
    el.closest(".select__control")!.addEventListener("mousedown", () => {
      close();
      menu = Object.assign(document.createElement("div"), { role: "listbox" });
      for (const t of options.filter((x) => !chosen.includes(x))) {
        const row = Object.assign(document.createElement("div"), { role: "option", textContent: t });
        row.addEventListener("click", () => {
          close();
          if (o.max && chosen.length >= o.max) return;
          chosen.push(t);
          const chip = Object.assign(document.createElement("div"), { className: "select__multi-value" });
          if (o.chipRole) chip.setAttribute("role", "option");
          chip.innerHTML = `<div class="select__multi-value__label">${t}</div>`;
          el.before(chip);
        });
        menu.append(row);
      }
      document.querySelector(".select__container")!.append(menu);
    });
    el.addEventListener("keydown", (e) => e.key === "Escape" && close());
    document.addEventListener("mousedown", (e) => !document.querySelector(".select__container")?.contains(e.target as Node) && close());
    return { el, chosen };
  }
  const LABEL = "Languages (select all that apply)";

  it("two of three found: to check, the missing one named", async () => {
    const m = multi(["English", "French", "German"]);
    const { result, item, id } = await apply({ [LABEL]: ["German", "Klingon", "English"] }, { all: true });
    expect(m.chosen).toEqual(["German", "English"]);
    expect(result.shown[id(LABEL)]).toBe("German, English");
    expect(result.notes[id(LABEL)]).toBe("Not found: Klingon");
    expect(item(LABEL)).toMatchObject({ status: "check", reason: "Not found: Klingon" });
  });

  it("a choice the page didn't keep is named too", async () => {
    multi(["English", "French", "German"], { max: 1 });
    const { result, id } = await apply({ [LABEL]: ["German", "English"] }, { all: true });
    expect(result.shown[id(LABEL)]).toBe("German");
    expect(result.notes[id(LABEL)]).toBe("Not found: English");
  });

  it("none found: not filled", async () => {
    multi(["English"]);
    expect((await apply({ [LABEL]: ["Klingon", "Dothraki"] }, { all: true })).why(LABEL)).toBe("no option matches");
  });

  it("chips that look like options are neither options nor an open list (ruling 4)", async () => {
    const m = multi(["English", "French"], { chipRole: true });
    const next = mountFake({ label: "Next" });
    const escapes = vi.fn();
    m.el.addEventListener("keydown", (e) => e.key === "Escape" && escapes());
    const { result, id } = await apply({ [LABEL]: ["English", "French"], Next: "Yes" }, { all: true });
    expect(result.filled).toEqual([id(LABEL), id("Next")]);
    expect(result.shown[id(LABEL)]).toBe("English, French");
    expect(next.picks).toEqual(["Yes"]);
    expect(escapes).not.toHaveBeenCalled(); // Escape would clear the chips of many widgets
  });

  it.each([["inside the widget", true], ["beside it", false]])("so are a plain ARIA widget's, drawn again on each change: %s", async (_n, inside) => {
    const f: Fake = mountFake({ label: "Skills", options: ["Excel", "Python"], onPick: () => chips() });
    const box = document.createElement("div");
    if (inside) f.el.after(box);
    else document.body.append(box);
    const chips = () => (box.innerHTML = `<div role="listbox"><div role="option">${f.value}<span>×</span></div></div>`);
    const run = start();
    expect(await reason(choose(run, f.el, ["Excel"]))).toBe("chose Excel");
    if (inside) chips();
    const next = mountFake({ label: "Next" });
    expect(await reason(choose(run, next.el, ["No"]))).toBe("chose No");
    expect(box.querySelectorAll('[role="option"]')).toHaveLength(1);
  });
});

describe("typeahead", () => {
  function typeahead(results: (q: string) => string[], o: { keeps?: boolean; ignores?: boolean } = {}) {
    document.body.innerHTML = `<li><label for="loc">Current location</label><div><input id="loc" type="text"><div class="dropdown-container"><div class="dropdown-results"></div></div></div></li>`;
    const el = document.getElementById("loc") as HTMLInputElement;
    const box = document.querySelector(".dropdown-results")!;
    const typed: string[] = [];
    el.addEventListener("input", () => {
      typed.push(el.value);
      setTimeout(() => {
        box.replaceChildren(
          ...(el.value ? results(el.value) : []).map((c) => {
            const d = Object.assign(document.createElement("div"), { textContent: c });
            d.addEventListener("mousedown", () => {
              if (o.ignores) return;
              el.value = c;
              box.replaceChildren();
              if (o.keeps === false) setTimeout(() => (el.value = "Lon"), 100);
            });
            return d;
          }),
        );
      }, 20);
    });
    return { el, box, typed };
  }
  const LABEL = "Current location";

  it("picks the one result that fits, and it is to check", async () => {
    const t = typeahead(() => ["London, Ontario, Canada", "London, England, United Kingdom"]);
    const { result, id, item } = await apply({ [LABEL]: "London, United Kingdom" });
    expect(t.el.value).toBe("London, England, United Kingdom");
    expect(result.shown[id(LABEL)]).toBe(committedValue(t.el));
    expect(item(LABEL)).toMatchObject({ status: "check", reason: "Closest option: check it" });
    expect(t.typed).not.toContain("London, United Kingdom");
  });

  it("a US state's code is its name", async () => {
    const t = typeahead(() => ["San Francisco, California, United States", "San Francisco de Macorís, Dominican Republic"]);
    await apply({ [LABEL]: "San Francisco, CA" });
    expect(t.el.value).toBe("San Francisco, California, United States");
    const abroad = typeahead(() => ["Toronto, Ontario, Canada"]);
    expect((await apply({ [LABEL]: "Toronto, CA" })).why(LABEL)).toBe("no option matches");
    expect(abroad.el.value).toBe("");
  });

  it("a results list inside another one is read once", async () => {
    const t = typeahead(() => ["London, England"]);
    t.box.parentElement!.className = "city-suggestions";
    await apply({ [LABEL]: "London, England" });
    expect(t.el.value).toBe("London, England");
  });

  describe("places, part by part", () => {
    const SF = ["San Francisco, California, United States", "San Francisco de Macorís, Dominican Republic"];
    const LONDONS = ["London, England, United Kingdom", "London, Ontario, Canada"];
    const NO = "no option matches";
    const TWO = "two options match";

    it.each([
      ["San Francisco, California, United States", SF, "exact", "filled"],
      ["San Francisco, CA, USA", SF, "synonym", "filled"],
      ["San Francisco, CA, United States", SF, "synonym", "filled"],
      ["San Francisco, California, US", SF, "synonym", "filled"],
      ["Singapore", ["Singapore", "Singapore Strait, Indonesia"], "exact", "filled"],
      ["Singapore, Singapore", ["Singapore, Singapore", "Singapore"], "exact", "filled"],
      ["Berlin, Germany", ["Berlin, Germany", "Berlin, Maryland, United States"], "exact", "filled"],
      ["San Francisco, California", SF, "contained", "check"],
      ["San Francisco, CA", SF, "contained", "check"],
      ["San Francisco, USA", SF, "contained", "check"],
      ["London, United Kingdom", LONDONS, "contained", "check"],
      ["London, UK", LONDONS, "contained", "check"],
    ])("%s is chosen", async (value, results, grade, status) => {
      const t = typeahead(() => results);
      const { result, id, item } = await apply({ [LABEL]: value });
      expect(t.el.value).toBe(results[0]);
      expect([result.grades[id(LABEL)], item(LABEL)?.status]).toEqual([grade, status]);
    });

    it.each([
      ["a bare city, though only one result has it whole", "San Francisco", SF, NO],
      ["a bare city, with several", "London", LONDONS, TWO],
      ["the country of another city's", "San Francisco, Dominican Republic", SF, NO],
      ["parts the other way round", "California, San Francisco", SF, NO],
      ["the city left out", "California, United States", SF, NO],
      ["the same parts in another order", "London, United Kingdom, England", LONDONS, NO],
      ["a part the result lacks", "San Francisco, Texas, United States", SF, NO],
      ["a result with fewer parts", "Paris, France", ["Paris"], NO],
      ["a part that is only a word of the result's", "London, Kingdom", LONDONS, NO],
      ["two with the same parts", "London, Canada", ["London, Ontario, Canada", "London, Quebec, Canada"], TWO],
      ["two exact ones", "London, Ontario, Canada", ["London, Ontario, Canada", "London, Ontario, Canada"], TWO],
      ["a state's code that is also a country's", "Toronto, CA", ["Toronto, Ontario, Canada"], NO],
    ])("%s: blank", async (_n, value, results, why) => {
      const t = typeahead(() => results);
      const r = await apply({ [LABEL]: value });
      expect([r.result.filled, r.why(LABEL), t.el.value]).toEqual([[], why, ""]);
    });

    it("a result with more parts is refused where only exact and synonym matches count", async () => {
      const t = typeahead(() => SF);
      expect(await reason(choose(start(), t.el, ["San Francisco, CA"], { safeOnly: true }))).toBe(NO);
      expect(await reason(choose(start(), t.el, ["San Francisco, CA, USA"], { safeOnly: true }))).toBe(`chose ${SF[0]}`);
    });
  });

  it("two results that fit equally: not filled, text cleared", async () => {
    const t = typeahead(() => ["Paris, Texas, United States", "Paris, Maine, United States"]);
    const r = await apply({ [LABEL]: "Paris, United States" });
    expect([r.why(LABEL), t.el.value]).toEqual(["two options match", ""]);
  });

  it.each([["dropped", { keeps: false }], ["ignored", { ignores: true }]])("a result that is %s: not filled, text cleared", async (_n, o) => {
    const t = typeahead(() => ["London, England"], o);
    const r = await apply({ [LABEL]: "London, England" });
    expect([r.result.filled, r.why(LABEL), t.el.value]).toEqual([[], "the page didn't keep the choice", ""]);
  });

  it("a one-word place: the query isn't the term, and typed text doesn't count", async () => {
    const t = typeahead((q) => ["London"].filter((c) => c.startsWith(q)));
    const { result } = await apply({ [LABEL]: "London" });
    expect(t.typed).not.toContain("London");
    expect([result.filled.length, t.el.value]).toEqual([1, "London"]);
    const same = typeahead(() => ["Oslo"], { ignores: true });
    expect((await apply({ [LABEL]: "Oslo, Norway" })).result.filled).toEqual([]);
    expect(same.el.value).toBe("");
  });

  it("no result: not filled, text cleared", async () => {
    const t = typeahead(() => []);
    const r = await apply({ [LABEL]: "Narnia" });
    expect([r.result.filled, t.el.value]).toEqual([[], ""]);
  });
});

describe("what else changed", () => {
  it("Country clears State: listed, not put back", async () => {
    document.body.innerHTML = `<label for="st">State</label><select id="st"><option value="">-</option><option value="oh" selected>Ohio</option></select>`;
    const st = document.querySelector("select")!;
    mountFake({ label: "Country", options: ["Spain"], onPick: () => (st.value = "") });
    const { result, item, id } = await apply({ Country: "Spain" });
    expect(st.value).toBe("");
    expect(result.changed).toEqual([{ fieldId: id("State"), by: id("Country"), before: "Ohio", after: "" }]);
    expect(item("State")).toMatchObject({ status: "check", value: "", reason: 'Changed from "Ohio" to "" when Country was filled' });
    expect(item("Country")?.status).toBe("filled");
  });

  it.each([
    ["a select", `<label for="c">Country</label><select id="c"><option value="">-</option><option>Spain</option></select>`],
    ["a radio", `<fieldset><legend>Country</legend><label><input type="radio" name="c" id="c" value="Spain">Spain</label><label><input type="radio" name="c" value="Italy">Italy</label></fieldset>`],
  ])("also when %s is what changes another field", async (_n, html) => {
    document.body.innerHTML = `${html}<label for="r">Region</label><input id="r" value="Normandy">`;
    document.getElementById("c")!.addEventListener("change", () => ((document.getElementById("r") as HTMLInputElement).value = ""));
    const { result, id } = await apply({ Country: "Spain" });
    expect(result.changed).toEqual([{ fieldId: id("Region"), by: id("Country"), before: "Normandy", after: "" }]);
  });

  it("a neighbour that is filled afterwards, or put back by the page, isn't listed", async () => {
    document.body.innerHTML = `<label for="a">Alpha</label><input id="a" value="x">`;
    const a = document.getElementById("a") as HTMLInputElement;
    const state = mountFake({ label: "State", button: true, named: "open", options: ["Ohio", "Utah"] });
    state.el.textContent = "Ohio";
    document.body.prepend(state.box);
    const country = mountFake({ label: "Country", onPick: () => ((state.el.textContent = "Select One"), (a.value = ""), setTimeout(() => (a.value = "x"), 500)), options: ["Spain"] });
    document.body.prepend(country.box);
    const { result, id } = await apply({ Country: "Spain", State: "Utah" });
    expect(result.filled.sort()).toEqual([id("Country"), id("State")].sort());
    expect(result.changed).toEqual([]);
  });

  it("a neighbour the page drew again is still compared, and can still be filled", async () => {
    const state = mountFake({ label: "State", button: true, named: "open", options: ["Ohio"] });
    const region = mountFake({ label: "Region", button: true, named: "open" });
    region.el.textContent = "North";
    const redraw = (f: Fake) => {
      const copy = f.el.cloneNode(false) as HTMLElement;
      copy.removeAttribute("data-af-id");
      copy.textContent = "Select One";
      f.el.replaceWith(copy);
    };
    mountFake({ label: "Country", options: ["Spain"], onPick: () => redraw(region) });
    const { result, id } = await apply({ Country: "Spain" });
    expect(result.changed).toEqual([{ fieldId: id("Region"), by: id("Country"), before: "North", after: "" }]);
    expect(state.picks).toEqual([]);
  });

  it("a choice that leaves something else in its own field says so", async () => {
    const f = mountFake({ label: "Plan", button: true, named: "open", options: ["Basic", "Full"], onPick: () => (f.el.textContent = "Full") });
    const { result, item, id } = await apply({ Plan: "Basic" });
    expect(result.filled).toEqual([]);
    expect(result.changed).toEqual([{ fieldId: id("Plan"), by: id("Plan"), before: "", after: "Full" }]);
    expect(item("Plan")).toMatchObject({ status: "needs", value: "Full" });
    expect(item("Plan")!.reason).toContain("the page didn't keep the choice");
    expect(item("Plan")!.reason).toContain("Full");
  });

  it("formatting of a text isn't a change", async () => {
    document.body.innerHTML = `<label for="p">Phone</label><input id="p">`;
    const p = document.getElementById("p") as HTMLInputElement;
    mountFake({ label: "Country", options: ["Spain"], onPick: () => (p.value = "(020) 555-0101") });
    const { result } = await apply({ Phone: "020 5550101", Country: "Spain" });
    expect([result.changed, result.filled.length]).toEqual([[], 2]);
  });
});

describe("the candidate uses the page while a field is being chosen", () => {
  const trusted = new WeakSet<Event>();
  const run = (t: Partial<ChoiceTimings> = {}) => start(t, { isUserEvent: (e) => trusted.has(e) });
  const act = (el: Element, type = "pointerdown") => {
    const e = type.startsWith("key") ? new KeyboardEvent(type, { key: "a", bubbles: true }) : new MouseEvent(type, { bubbles: true });
    trusted.add(e);
    el.dispatchEvent(e);
  };
  const TOUCHED = "you used the page meanwhile";

  it("a touch on another control stops the field, clears the typed text and is reported", async () => {
    document.body.innerHTML = `<button id="t">Help</button>`;
    const f = mountFake({ label: "City", search: "only", delayMs: 200, options: ["London"], named: "before" });
    f.el.addEventListener("input", () => value(f) && setTimeout(() => act(document.getElementById("t")!), 60), { once: true });
    const r = await apply({ City: "London" }, {}, run());
    expect([f.picks, value(f), r.result.filled]).toEqual([[], "", []]);
    expect(r.item("City")).toMatchObject({ status: "needs", reason: `Couldn't fill: ${TOUCHED}` });
  });

  it("so does a touch on this dropdown itself, and the candidate's choice stays", async () => {
    const f = mountFake({ delayMs: 150, named: "before" });
    f.el.addEventListener("click", () =>
      setTimeout(() => {
        act(f.el);
        f.openNow();
        (f.lists[0].children[1] as HTMLElement).click();
      }, 50), { once: true });
    expect(await reason(choose(run(), f.el, ["Yes"]))).toBe(TOUCHED);
    expect([f.picks, value(f)]).toEqual([["No"], "No"]);
  });

  it("text the candidate went on typing is theirs", async () => {
    const f = mountFake({ search: "only", delayMs: 300, options: ["London"], named: "before" });
    f.el.addEventListener("input", () => setTimeout(() => (act(f.el, "keydown"), ((f.el as HTMLInputElement).value = "Londres"))), { once: true });
    expect(await reason(choose(run(), f.el, ["London"]))).toBe(TOUCHED);
    expect(value(f)).toBe("Londres");
  });

  it("the next field is still filled", async () => {
    const a = mountFake({ label: "A", delayMs: 150, named: "before" });
    const b = mountFake({ label: "B", named: "before" });
    document.body.insertAdjacentHTML("beforeend", `<button id="t">Help</button>`);
    a.el.addEventListener("click", () => setTimeout(() => act(document.getElementById("t")!), 40), { once: true });
    const r = await apply({ A: "Yes", B: "Yes" }, {}, run());
    expect(r.result.filled).toEqual([r.id("B")]);
    expect([a.picks, b.picks]).toEqual([[], ["Yes"]]);
  });

  it.each([["before the option is clicked", "click"], ["while the choice is being proved", "pick"]] as const)("a list they open meanwhile is not closed on them: %s", async (_n, when) => {
    const theirs = mountFake({ label: "Theirs", named: "before", escapeClears: true, options: ["X", "Y"] });
    const open = () => setTimeout(() => (act(theirs.el), theirs.openNow()), 60);
    const a = mountFake({ label: "A", named: "before", delayMs: 150, onPick: () => when === "pick" && open() });
    if (when === "click") a.el.addEventListener("click", open, { once: true });
    const b = mountFake({ label: "B", named: "before" });
    const r = await apply({ A: "Yes", B: "Yes" }, {}, run());
    expect(theirs.lists).toHaveLength(1);
    expect(a.lists).toHaveLength(0);
    expect(r.why("B")).toBe("another list stayed open");
    expect(b.picks).toEqual([]);
    expect(r.result.filled).toEqual(when === "pick" ? [r.id("A")] : []);
  });

  it("a list they asked for that comes during the next field isn't closed on them", async () => {
    const theirs = mountFake({ label: "Theirs", named: "before", options: ["X", "Y"], closes: ["escape"] });
    const a = mountFake({ label: "A", named: "before", delayMs: 150 });
    const r = run();
    act(theirs.el);
    a.el.addEventListener("click", () => setTimeout(() => theirs.openNow(), 60), { once: true });
    expect(await reason(choose(r, a.el, ["Yes"]))).toBe("chose Yes");
    expect([theirs.lists.length, a.lists.length]).toEqual([1, 0]);
    const b = mountFake({ named: "before", delayMs: 150 });
    theirs.lists.splice(0).forEach((l) => l.remove());
    b.el.addEventListener("click", () => setTimeout(() => theirs.openNow(), 60), { once: true });
    expect(await reason(choose(r, b.el, ["Perhaps"]))).toBe("no option matches");
    expect([theirs.lists.length, b.lists.length]).toEqual([1, 0]);
  });

  it("a click on the page background doesn't stop a field whose list is named", async () => {
    const f = mountFake({ delayMs: 150, named: "before" });
    f.el.addEventListener("click", () => setTimeout(() => act(document.body), 40), { once: true });
    expect(await reason(choose(run(), f.el, ["Yes"]))).toBe("chose Yes");
  });

  it("a dropdown the candidate answered during the Fill is left alone", async () => {
    const a = mountFake({ label: "A", named: "before", button: true });
    const fields = extractFields(document);
    const r = run();
    act(a.el);
    a.openNow();
    (a.lists[0].children[1] as HTMLElement).click();
    const result = await applyAssignments(document, fields, [{ fieldId: fields[0].id, value: "Yes", source: "llm" }], null, undefined, r);
    expect([a.picks, a.value, result.filled]).toEqual([["No"], "No", []]);
    expect(result.skipped).toEqual([{ fieldId: fields[0].id, reason: TOUCHED }]);
    expect(result.changed).toEqual([]);
  });

  it("a typeahead doesn't close the candidate's list either", async () => {
    document.body.innerHTML = `<li><label for="loc">Current location</label><div><input id="loc" type="text"><div class="dropdown-results"></div></div></li>`;
    const theirs = mountFake({ label: "Theirs", named: "before", options: ["X", "Y"] });
    const r = run();
    act(theirs.el);
    theirs.openNow();
    const el = document.getElementById("loc") as HTMLInputElement;
    expect(await reason(choose(r, el, ["London, England"]))).toBe("another list stayed open");
    expect([theirs.lists.length, el.value]).toEqual([1, ""]);
  });

  it("after a touch, the other choices of a multi-select are left to the candidate", async () => {
    const f = mountFake({ label: "Skills", named: "before", options: ["Excel", "Python"], onPick: () => act(f.el) });
    const fields = extractFields(document);
    const result = await applyAssignments(document, fields, [{ fieldId: fields[0].id, value: ["Excel", "Python"], all: true, source: "llm" }], null, undefined, run());
    expect(f.picks).toEqual(["Excel"]);
    expect(result.notes[fields[0].id] ?? result.skipped[0]?.reason).toContain(TOUCHED);
  });

  it("another choice they make while ours is being proved is theirs, and said to be", async () => {
    const f = mountFake({ named: "before" });
    f.el.addEventListener("blur", () => setTimeout(() => (act(f.el), f.value === "Yes" && ((f.value = "No"), ((f.el as HTMLInputElement).value = "No"))), 60));
    expect(await reason(choose(run(), f.el, ["Yes"]))).toBe(TOUCHED);
    expect(value(f)).toBe("No");
  });

  it("what the candidate changed elsewhere isn't blamed on the Fill", async () => {
    document.body.innerHTML = `<label for="n">Name</label><input id="n">`;
    const n = document.getElementById("n") as HTMLInputElement;
    mountFake({ label: "A", named: "before", onPick: () => (act(n, "keydown"), (n.value = "Ada")) });
    expect((await apply({ A: "Yes" }, {}, run())).result.changed).toEqual([]);
  });
});

describe("late lists (ruling 5)", () => {
  it("one that comes long after its widget timed out is closed before the next field", async () => {
    const run = start({ listMs: 100 });
    const late = mountFake({ named: "before", delayMs: 900, options: ["X", "Y"] });
    const next = mountFake({ named: "before" });
    expect(await reason(choose(run, late.el, ["X"]))).toBe("its list didn't open");
    await wait(800);
    expect(late.lists).toHaveLength(1);
    expect(await reason(choose(run, next.el, ["Yes"]))).toBe("chose Yes");
    expect([late.lists, late.picks]).toEqual([[], []]);
  });

  it.each([["named", { named: "before" as const }], ["closed only by its button", { button: true, closes: ["toggle" as const], named: "open" as const }]])("and at the end of the Fill: %s", async (_n, o) => {
    const run = start({ listMs: 100, settleMs: 300 });
    const late = mountFake({ label: "Late", delayMs: 700, ...o });
    mountFake({ label: "Next", named: "before", delayMs: 60 });
    await apply({ Late: "X", Next: "Yes" }, {}, run);
    await wait(250);
    expect([late.lists, late.picks]).toEqual([[], []]);
  });

  it("one is closed at the end even when the candidate used the page", async () => {
    const trusted = new WeakSet<Event>();
    const run = start({ listMs: 100, settleMs: 300 }, { isUserEvent: (e) => trusted.has(e) });
    document.body.innerHTML = `<button id="t">Help</button>`;
    const late = mountFake({ label: "Late", delayMs: 700, named: "before" });
    mountFake({
      label: "Next", named: "before", onPick: () => {
        const e = new MouseEvent("pointerdown", { bubbles: true });
        trusted.add(e);
        document.getElementById("t")!.dispatchEvent(e);
      },
    });
    await apply({ Late: "X", Next: "Yes" }, {}, run);
    await wait(250);
    expect(late.lists).toEqual([]);
  });

  it("one that comes just after the last field is closed too", async () => {
    const run = start({ listMs: 100, settleMs: 300 });
    const late = mountFake({ label: "Late", delayMs: 900, named: "before" });
    mountFake({ label: "Next", named: "before" });
    await apply({ Late: "X", Next: "Yes" }, {}, run);
    await wait(500);
    expect([late.lists, late.picks]).toEqual([[], []]);
  });

  it("the unnamed list of a field that was stopped is never the next one's", async () => {
    const run = start();
    const a = mountFake({ label: "A", delayMs: 400 });
    const elsewhere = mountFake({ label: "Elsewhere" });
    a.el.addEventListener("click", () => setTimeout(() => elsewhere.el.focus(), 60), { once: true }); // a page script
    expect((await choose(run, a.el, ["Yes"])).ok).toBe(false);
    const b = mountFake({ label: "B", delayMs: 60_000 });
    expect((await choose(run, b.el, ["Yes"])).ok).toBe(false);
    expect([a.picks, b.picks]).toEqual([[], []]);
  });

  it("nor are the results of a search that came too late for it", async () => {
    document.body.innerHTML = `<label for="s">School</label><input id="s" role="combobox">`;
    const el = document.getElementById("s") as HTMLInputElement;
    const clicked = vi.fn();
    const show = (texts: string[]) => {
      document.querySelector("ul")?.remove();
      const list = Object.assign(document.createElement("ul"), { role: "listbox" });
      list.className = "virtual";
      list.innerHTML = texts.map((t) => `<li role="option">${t}</li>`).join("");
      list.addEventListener("click", clicked);
      document.body.append(list);
    };
    el.addEventListener("click", () => show(["Aalto", "Bocconi"]));
    el.addEventListener("input", () => el.value && setTimeout(() => show(["Yes", "No"]), 900));
    el.addEventListener("keydown", (e) => e.key === "Escape" && document.querySelector("ul")?.remove());
    const run = start();
    expect(await reason(choose(run, el, ["Yes"]))).toBe("no option matches");
    const b = mountFake({ label: "B", delayMs: 60_000 });
    expect((await choose(run, b.el, ["Yes"])).ok).toBe(false);
    expect(clicked).not.toHaveBeenCalled();
  });

  it("a list the candidate has open at the end stays open", async () => {
    const trusted = new WeakSet<Event>();
    const run = start({}, { isUserEvent: (e) => trusted.has(e) });
    const mine = mountFake({ label: "Mine", named: "before" });
    const other = mountFake({
      label: "Other", named: "before", onPick: () => {
        const e = new MouseEvent("pointerdown", { bubbles: true });
        trusted.add(e);
        setTimeout(() => (mine.el.dispatchEvent(e), mine.openNow()), 600);
      },
    });
    const before = apply({ Other: "Yes" }, {}, run);
    await wait(650);
    await before;
    expect(other.value).toBe("Yes");
    await wait(100);
    expect(mine.lists).toHaveLength(1);
  });
});

describe("reasons in the review", () => {
  const llm = (answers: Record<string, string>) => ({
    async matchFields(req: { user: string }) {
      const fields = JSON.parse(/<fields>\n([\s\S]*)\n<\/fields>/.exec(req.user)![1]) as Array<{ id: string; label: string }>;
      return { answers: fields.map((f) => ({ fieldId: f.id, value: answers[f.label] ?? null, values: null, origin: "cv" as const, confidence: "high" as const })) };
    },
  });
  const fill = async (answers: Record<string, string> = {}) => {
    const r = await fillPage(document, { profile: sampleProfile(), extras: [], llm: llm(answers) });
    return (label: string) => r.items.find((i) => i.label === label);
  };

  it("a button whose list couldn't be read needs the candidate, though it isn't required", async () => {
    const f = mountFake({ label: "Level", button: true, named: "before", delayMs: 60_000 });
    const item = await fill({ Level: "Yes" });
    expect(item("Level")).toMatchObject({ status: "needs", required: false, reason: "Couldn't fill: its list didn't open" });
    expect(f.picks).toEqual([]);
  }, 20_000);

  it("a button whose list isn't whole says so", async () => {
    mountFake({ label: "Field", button: true, named: "before", virtualized: true, options: ["A", "B", "C", "D"] });
    expect((await fill())("Field")).toMatchObject({ status: "needs", reason: "Couldn't fill: its list is too long to choose from safely" });
  }, 20_000);

  it("an input that couldn't be filled says why; one nobody had an answer for isn't listed", async () => {
    mountFake({ label: "Level", named: "before", options: ["Junior", "Senior"] });
    mountFake({ label: "Other", named: "before" });
    const item = await fill({ Level: "Principal" });
    expect(item("Level")).toMatchObject({ status: "needs", reason: "Couldn't fill: no option matches" });
    expect(item("Other")).toBeUndefined();
  }, 20_000);

  it("fillPage reports what changed along the way", async () => {
    document.body.innerHTML = `<label for="r">Region</label><input id="r" value="Normandy">`;
    mountFake({ label: "Country", named: "before", options: ["Spain"], onPick: () => ((document.getElementById("r") as HTMLInputElement).value = "") });
    const r = await fillPage(document, { profile: sampleProfile(), extras: [], llm: llm({ Country: "Spain" }) });
    expect(r.changed).toEqual([expect.objectContaining({ before: "Normandy", after: "" })]);
    expect(r.filled).toHaveLength(1);
  }, 20_000);

  it("two things to check in one field are both said", () => {
    const f = { id: "f1", kind: "combobox", label: "Languages", name: "", placeholder: "", autocomplete: "", required: false, section: "", currentValue: "" } as FieldDescriptor;
    const result = { filled: ["f1"], skipped: [], snapshots: {}, shown: { f1: "English (native)" }, targets: {}, grades: { f1: "contained" as const }, notes: { f1: "Not found: Latin" }, changed: [] };
    const [item] = buildReview([f], [{ fieldId: "f1", value: "English", source: "llm", origin: "cv", confidence: "high" }], result);
    expect(item).toMatchObject({ status: "check", reason: "Not found: Latin. Closest option: check it" });
  });
});

it("a widget that isn't supported yet isn't touched", async () => {
  document.body.innerHTML = `<label for="sf">Currency</label><input id="sf" role="combobox" class="rcmpaginatedselectinput" aria-controls="9:_listSelect">`;
  const opened = vi.fn();
  const el = document.getElementById("sf")!;
  el.addEventListener("click", opened);
  expect(await reason(choose(start(), el, ["EUR"]))).toBe("this kind of list isn't supported yet");
  expect(opened).not.toHaveBeenCalled();
  expect(displayedValue(el)).toBe("");
});
