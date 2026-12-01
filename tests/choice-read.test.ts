// Reading a dropdown's options: only from its own list, or not at all.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OWN_UI_IDS, readOptions, startRun, TIMINGS, type ChoiceRun, type ChoiceTimings, type RunOptions } from "../src/core/choice.ts";
import { fakes, mountFake, openListCount, wait, type Fake, type FakeOptions } from "./fakes.ts";

import { sampleProfile } from "./helpers.ts";

const T: ChoiceTimings = { listMs: 400, stableMs: 40, keepMs: 40, settleMs: 160, probeBudgetMs: 20_000 };
const runs: ChoiceRun[] = [];
const start = (t: Partial<ChoiceTimings> = {}, o: RunOptions = {}) => {
  const run = startRun(document, { ...T, ...t }, o);
  runs.push(run);
  return run;
};
const labels = (r: { options: Array<{ label: string }> }) => r.options.map((o) => o.label);
const YES_NO = ["Yes", "No"];

beforeEach(() => {
  document.body.innerHTML = "";
});

/** Nothing the engine opened stays open, nothing was clicked, no text was left. */
function clean(...fakes: Fake[]) {
  expect(openListCount()).toBe(0);
  for (const f of fakes) {
    expect(f.picks).toEqual([]);
    if (f.el instanceof HTMLInputElement) expect(f.el.value).toBe("");
  }
}

it("uses the spec's timings", () => {
  expect(TIMINGS).toEqual({ listMs: 4000, stableMs: 150, keepMs: 300, settleMs: 2000, probeBudgetMs: 45000 });
});

describe("its own list", () => {
  it.each([
    ["named, at once", { named: "before" }],
    ["named, at 80% of the wait", { named: "before", delayMs: 320 }],
    ["named only once open", { named: "open", delayMs: 100 }],
    ["named by a button once open", { named: "open", button: true, closes: ["toggle"] }],
    ["inside the widget", { inside: true, delayMs: 60 }],
    ["newly appeared, unnamed", { delayMs: 60 }],
    ["unnamed options without a listbox", { bare: true }],
    ["whose aria-controls names nothing", { named: "missing" }],
  ] as const)("%s", async (_name, o) => {
    const f = mountFake({ ...o, closes: "closes" in o ? [...o.closes] : undefined });
    expect(await readOptions(start(), f.el)).toEqual({ options: YES_NO.map((v) => ({ value: v, label: v })), completeness: "complete" });
    expect(f.opens).toBe(1);
    clean(f);
  });

  it("is every element with the named id, in order", async () => {
    const f = mountFake({ named: "before", duplicateId: true, options: ["A", "B", "C", "D", "E"] });
    const r = await readOptions(start(), f.el);
    expect(labels(r)).toEqual(["A", "B", "C", "D", "E"]);
    expect(r.completeness).toBe("complete");
    clean(f);
  });

  it("keeps repeated labels: two options that look the same stay two", async () => {
    const f = mountFake({ named: "before", options: ["France", "Albania", "France"] });
    expect(labels(await readOptions(start(), f.el))).toEqual(["France", "Albania", "France"]);
  });

  it("leaves out disabled options and placeholders", async () => {
    const f = mountFake({ named: "before", options: ["Select One", "Mr", "Dr", "Other"], disabled: ["Other"] });
    expect(labels(await readOptions(start(), f.el))).toEqual(["Mr", "Dr"]);
  });

  it("waits for a list that says it is loading", async () => {
    const f = mountFake({ named: "before", options: ["Loading..."] });
    setTimeout(() => f.lists[0].replaceChildren(...["A", "B"].map((t) => Object.assign(document.createElement("div"), { textContent: t, role: "option" }))), 150);
    expect(labels(await readOptions(start(), f.el))).toEqual(["A", "B"]);
  });

  it("is read only once it has stopped changing", async () => {
    const f = mountFake({ named: "before", growMs: 70, options: ["A", "B", "C", "D"] });
    expect(labels(await readOptions(start({ stableMs: 150 }), f.el))).toEqual(["A", "B", "C", "D"]);
    clean(f);
  });

  it("is never the list another widget names", async () => {
    const a = mountFake({ named: "before", options: ["A1", "A2"], closes: ["escape"] });
    const b = mountFake({ options: ["B1", "B2"], delayMs: 10_000 });
    const run = start();
    b.el.addEventListener("click", () => setTimeout(() => a.openNow(), 30));
    expect(await readOptions(run, b.el)).toEqual({ options: [], completeness: "unknown", reason: "its list didn't open" });
    clean(a, b);
  });

  it("is the one it names, even when another list turns up first", async () => {
    const f = mountFake({ named: "before", delayMs: 250 });
    const foreign = mountFake({ options: ["X", "Y"] });
    f.el.addEventListener("click", () => setTimeout(() => foreign.openNow(), 30));
    expect(labels(await readOptions(start(), f.el))).toEqual(YES_NO);
    clean(f, foreign);
  });

  it("is read without the pills of what is already chosen", async () => {
    const f = mountFake({ named: "before", options: ["France", "Italy"] });
    f.el.addEventListener("click", () => f.lists[0].insertAdjacentHTML("afterbegin", `<div role="option" data-automation-id="selectedItem">Spain</div>`));
    expect(labels(await readOptions(start(), f.el))).toEqual(["France", "Italy"]);
  });

  it("is never a list inside another widget", async () => {
    const a = mountFake({ inside: true, options: ["A1", "A2"] });
    const b = mountFake({ delayMs: 10_000 });
    b.el.addEventListener("click", () => setTimeout(() => a.openNow(), 30));
    expect((await readOptions(start(), b.el)).reason).toBe("its list didn't open");
    clean(a, b);
  });

  it("is never a list that was visible before the Fill", async () => {
    leavesLists();
    document.body.innerHTML = `<ul role="listbox" id="jobs"><li role="option">Analyst</li><li role="option">Trader</li></ul>`;
    const run = start();
    const none = mountFake({ delayMs: 10_000 });
    expect(await readOptions(run, none.el)).toEqual({ options: [], completeness: "unknown", reason: "its list didn't open" });
    const own = mountFake({ named: "before" });
    expect(labels(await readOptions(run, own.el))).toEqual(YES_NO);
    expect(openListCount()).toBe(2);
    // Hidden and shown again when this widget opens: still the page's, not the widget's.
    const jobs = document.getElementById("jobs")!;
    jobs.hidden = true;
    run.unnamedTimedOut = false;
    const trick = mountFake({ delayMs: 10_000 });
    trick.el.addEventListener("click", () => (jobs.hidden = false));
    expect((await readOptions(run, trick.el)).reason).toBe("its list didn't open");
  });

  it("isn't a pill of chosen values, which looks like an open list", async () => {
    leavesLists();
    document.body.innerHTML = `<ul role="listbox" data-automation-id="selectedItemList"><li><div role="option" data-automation-id="selectedItem">France (+33)</div></li></ul>`;
    const run = start();
    const f = mountFake({ named: "open", button: true, closes: ["toggle"], delayMs: 100, options: ["Mr", "Ms"] });
    expect(labels(await readOptions(run, f.el))).toEqual(["Mr", "Ms"]);
  });
});

describe("stops", () => {
  it("two new lists", async () => {
    const f = mountFake({ twin: true });
    expect(await readOptions(start(), f.el)).toEqual({ options: [], completeness: "unknown", reason: "more than one list opened" });
    clean(f);
  });

  it("the candidate opens another unnamed dropdown meanwhile", async () => {
    const f = mountFake({ delayMs: 100 });
    const other = mountFake({ options: ["X", "Y"] });
    f.el.addEventListener("click", () => setTimeout(() => other.openNow(), 100));
    expect((await readOptions(start(), f.el)).reason).toBe("more than one list opened");
    clean(f, other);
  });

  it.each(["before", false] as const)("another widget's list that won't close (named: %s)", async (named) => {
    leavesLists();
    const run = start();
    const a = mountFake({ named, closes: [] });
    const b = mountFake({ named: "before" });
    a.openNow();
    expect(await readOptions(run, b.el)).toEqual({ options: [], completeness: "unknown", reason: "another list stayed open" });
    expect(b.opens).toBe(0);
    expect([a.picks, b.picks]).toEqual([[], []]);
  });

  it("a named list already open before the Fill is closed first", async () => {
    const a = mountFake({ named: "before", options: ["A1", "A2"] });
    const b = mountFake();
    a.openNow();
    expect(labels(await readOptions(start(), b.el))).toEqual(YES_NO);
    clean(a, b);
  });

  it("after an unnamed widget timed out, unnamed widgets stay blank and named ones still work", async () => {
    const run = start();
    const late = mountFake({ delayMs: 10_000 });
    const unnamed = mountFake();
    const unnamedToo = mountFake({ button: true });
    const named = mountFake({ named: "before" });
    const namedOnOpen = mountFake({ named: "open", button: true });
    const inside = mountFake({ inside: true });
    expect((await readOptions(run, late.el)).reason).toBe("its list didn't open");
    expect(run.unnamedTimedOut).toBe(true);
    for (const f of [unnamed, unnamedToo]) expect(await readOptions(run, f.el)).toEqual({ options: [], completeness: "unknown", reason: "can't tell which list is its own" });
    for (const f of [named, namedOnOpen, inside]) expect(labels(await readOptions(run, f.el))).toEqual(YES_NO);
    clean(unnamed, unnamedToo, named, namedOnOpen, inside);
  });

  it("a named widget that timed out doesn't count", async () => {
    const run = start({ listMs: 120 });
    const named = mountFake({ named: "before", options: ["Loading..."] });
    expect((await readOptions(run, named.el)).reason).toBe("its list didn't open");
    expect(run.unnamedTimedOut).toBe(false);
  });

  it("no time left: the widget isn't even opened", async () => {
    const f = mountFake();
    expect(await readOptions(start({ probeBudgetMs: 0 }), f.el)).toEqual({ options: [], completeness: "unknown", reason: "no time left to read it" });
    expect(f.opens).toBe(0);
  });

  it("no read starts that closing its list could carry past the time allowed", async () => {
    const run = start({ probeBudgetMs: 2600 });
    const t0 = Date.now();
    const stuck: Fake[] = [];
    for (let i = 0; i < 4; i++) stuck.push(mountFake({ named: "before", delayMs: 500, closes: ["toggle"] }));
    const reasons: Array<string | undefined> = [];
    for (const f of stuck) reasons.push((await readOptions(run, f.el)).reason);
    expect(Date.now() - t0).toBeLessThan(2600);
    expect(reasons.at(-1)).toBe("no time left to read it");
    expect(stuck.at(-1)!.opens).toBe(0);
    stuck.forEach((f) => f.lists.forEach((l) => l.remove()));
  });

  it("a list that never stops changing", async () => {
    const f = mountFake({ named: "before", growMs: 20, options: Array.from({ length: 60 }, (_, i) => `O${i}`) });
    expect((await readOptions(start(), f.el)).options).toEqual([]);
    clean(f);
  });
});

describe("completeness", () => {
  it.each([
    ["virtualized rows", { virtualized: true, options: ["A", "B", "C", "D"] }, "partial"],
    ["aria-setsize above the count", { setsize: 159 }, "partial"],
    ["aria-setsize unknown", { setsize: -1 }, "partial"],
    ["aria-setsize equal to the count", { setsize: 2 }, "complete"],
  ] as const)("%s", async (_name, o, want) => {
    const f = mountFake({ named: "before", ...o, options: "options" in o ? [...o.options] : undefined });
    expect((await readOptions(start(), f.el)).completeness).toBe(want);
  });

  it.each([
    ["the list itself", `<ul id="pl" role="listbox" style="position:absolute;top:40px;transform:translate(0,4px)"><li role="option">A</li><li role="option">B</li></ul>`],
    ["the list itself, without a role", `<ul id="pl" style="position:absolute;top:40px"><li role="option">A</li><li role="option">B</li></ul>`],
    ["a listbox in the element it names", `<div id="pl"><ul role="listbox" style="position:absolute;top:40px"><li role="option">A</li><li role="option">B</li></ul></div>`],
  ])("a list placed by a positioning library isn't a virtualized one: %s", async (_n, html) => {
    leavesLists();
    document.body.innerHTML = `<button id="p" aria-haspopup="listbox" aria-controls="pl">Select One</button>${html}`;
    expect(await readOptions(start(), document.getElementById("p")!)).toMatchObject({ options: [{ label: "A" }, { label: "B" }], completeness: "complete" });
  });

  it("rows in positioned wrappers are", async () => {
    leavesLists();
    document.body.innerHTML = `<button id="p" aria-haspopup="listbox" aria-controls="pl">Select One</button><div id="pl" role="listbox"><div style="position:absolute;top:0px"><div role="option">A</div></div></div>`;
    expect((await readOptions(start(), document.getElementById("p")!)).completeness).toBe("partial");
  });

  it("an input that already held text may show a filtered list, so it isn't opened", async () => {
    const f = mountFake({ named: "before", text: "Ye" });
    expect(await readOptions(start(), f.el)).toEqual({ options: [], completeness: "unknown" });
    expect(f.opens).toBe(0);
    expect((f.el as HTMLInputElement).value).toBe("Ye"); // the candidate's text isn't ours to clear
    expect(openListCount()).toBe(0);
  });

  it("a select2 filled from a server is never complete", async () => {
    document.body.innerHTML = `<label id="l">Citizenship</label><select class="select2-hidden-accessible" id="s"></select><span class="select2-container"><span class="select2-selection" role="combobox" aria-labelledby="l" id="sel"></span></span>`;
    const sel = document.getElementById("sel")!;
    sel.addEventListener("mousedown", () => {
      sel.setAttribute("aria-owns", "res");
      document.body.insertAdjacentHTML("beforeend", `<ul role="listbox" id="res"><li role="option">France</li></ul>`);
    });
    sel.addEventListener("keydown", () => document.getElementById("res")?.remove());
    expect(await readOptions(start(), sel)).toEqual({ options: [{ value: "France", label: "France" }], completeness: "partial" });
  });

  it("a hidden select's options are read without opening anything, even with no time left", async () => {
    document.body.innerHTML = `<select class="select2-hidden-accessible"><option value="">Pick</option><option value="1">France</option><option value="2">Italy</option></select><span class="select2-container"><span class="select2-selection" role="combobox" id="sel"></span></span>`;
    const opened = vi.fn();
    document.getElementById("sel")!.addEventListener("mousedown", opened);
    const r = await readOptions(start({ probeBudgetMs: 0 }), document.getElementById("sel")!);
    expect(r).toEqual({ options: [{ value: "1", label: "France" }, { value: "2", label: "Italy" }], completeness: "complete" });
    expect(opened).not.toHaveBeenCalled();
  });

  it("a Workday search prompt is never complete, so it isn't opened to be read", async () => {
    document.body.innerHTML = `<div data-uxi-widget-type="multiselect"><input data-uxi-widget-type="selectinput" id="p"></div>`;
    const opened = vi.fn();
    document.getElementById("p")!.addEventListener("click", opened);
    const run = start();
    expect(await readOptions(run, document.getElementById("p")!)).toEqual({ options: [], completeness: "partial" });
    expect(opened).not.toHaveBeenCalled();
    expect(run.unnamedTimedOut).toBe(false);
  });
});

describe("late lists (recorded on SuccessFactors)", () => {
  it.each([
    ["before", true],
    ["before", false],
    [false, true],
    [false, false],
  ] as const)("a list that comes after Escape is never the next field's (named: %s, next named: %s)", async (named, nextNamed) => {
    const run = start({ listMs: 150, settleMs: 300 });
    const a = mountFake({ named, delayMs: 350, options: ["A1", "A2"] });
    const b = mountFake({ named: nextNamed ? "before" : false, delayMs: 120, options: ["B1", "B2"] });
    expect((await readOptions(run, a.el)).options).toEqual([]);
    const r = await readOptions(run, b.el);
    expect(labels(r).filter((l) => l.startsWith("A"))).toEqual([]);
    if (!r.options.length) expect(["another list stayed open", "can't tell which list is its own", "more than one list opened"]).toContain(r.reason);
    await wait(100);
    clean(a, b);
  });

  it("a list that comes shortly after its widget timed out is closed before the next field", async () => {
    const run = start({ listMs: 100, settleMs: 700 });
    const a = mountFake({ named: "before", delayMs: 400 });
    expect((await readOptions(run, a.el)).reason).toBe("its list didn't open");
    expect(openListCount()).toBe(0);
    await wait(400);
    expect(openListCount()).toBe(0);
  });

  it("a late list that won't close stops the next field", async () => {
    leavesLists();
    const run = start({ listMs: 100 });
    const a = mountFake({ named: "before", delayMs: 180, closes: [] });
    const b = mountFake({ named: "before" });
    await readOptions(run, a.el);
    expect((await readOptions(run, b.el)).reason).toBe("another list stayed open");
    expect(b.opens).toBe(0);
  });

  it.each([["escape"], ["outside"]] as const)("a list that script blur() doesn't close is closed by %s", async (how) => {
    const f = mountFake({ named: "before", closes: [how] });
    f.openNow();
    f.el.focus();
    f.el.blur();
    expect(openListCount()).toBe(2);
    expect(labels(await readOptions(start(), f.el))).toEqual(YES_NO);
    clean(f);
  });

  it("an outside click lands inside the form, never on a control", async () => {
    document.body.innerHTML = `<div role="dialog"><div id="panel"><form id="form"><button id="send">Submit</button></form></div></div>`;
    const hits: string[] = [];
    document.addEventListener("click", (e) => hits.push((e.target as Element).id || (e.target as Element).tagName), { once: false });
    const f = mountFake({ named: "before", closes: ["outside"] }, document.getElementById("form")!);
    await readOptions(start(), f.el);
    expect(hits.filter((h) => h !== f.el.id)).toEqual(["form"]);
    clean(f);
  });

  it.each(["true", "false"] as const)("aria-expanded=%s is no evidence that a list is open or closed", async (expanded) => {
    leavesLists();
    const run = start();
    const stuck = mountFake({ named: "before", closes: [], expanded });
    stuck.openNow();
    expect((await readOptions(run, mountFake({ named: "before" }).el)).reason).toBe("another list stayed open");
    document.body.innerHTML = "";
    const ok = mountFake({ named: "before", expanded });
    expect(labels(await readOptions(start(), ok.el))).toEqual(YES_NO);
    clean(ok);
  });

  it("text a widget writes into itself on opening is taken out again", async () => {
    const f = mountFake({ named: "before", autofill: "Yes" });
    await readOptions(start(), f.el);
    clean(f);
  });

  it("Escape carries the key code SuccessFactors reads", async () => {
    const f = mountFake({ named: "before", closes: ["outside", "escape"] });
    const codes: number[] = [];
    f.el.addEventListener("keydown", (e) => codes.push(e.keyCode));
    await readOptions(start(), f.el);
    expect(codes).toContain(27);
  });
});

describe("the candidate takes over while a list is being read", () => {
  const trusted = new WeakSet<Event>();
  const run = (t: Partial<ChoiceTimings> = {}) => start(t, { isUserEvent: (e) => trusted.has(e) });
  const act = (el: Element, type: string) => {
    const e = type.startsWith("key") ? new KeyboardEvent(type, { key: "a", bubbles: true }) : new MouseEvent(type, { bubbles: true });
    trusted.add(e);
    el.dispatchEvent(e);
  };
  const opensOther = (f: Fake, other: Fake, type: string, at = 60) =>
    f.el.addEventListener("click", () => setTimeout(() => (act(other.el, type), other.openNow()), at), { once: true });

  it.each([
    ["its own list comes later", 300, "pointerdown"],
    ["its own list never comes", 10_000, "pointerdown"],
    ["opened with the keyboard", 10_000, "keydown"],
  ] as const)("another unnamed dropdown is never read as its own: %s", async (_n, delayMs, type) => {
    const f = mountFake({ delayMs });
    const other = mountFake({ options: ["X", "Y"] });
    opensOther(f, other, type);
    const r = run();
    expect(await readOptions(r, f.el)).toEqual({ options: [], completeness: "unknown", reason: "more than one list opened" });
    // Its own list, or the candidate's, may still come: unnamed lists prove nothing from here on.
    expect((await readOptions(r, mountFake().el)).reason).toBe("can't tell which list is its own");
    clean(f, other);
  });

  it.each([
    ["a button", `<button id="t">Help</button>`, "pointerdown"],
    ["a label", `<label id="t">Other question</label>`, "pointerdown"],
    ["a text box, by typing", `<input id="t">`, "keydown"],
    ["a custom control", `<div id="t" role="button">Pick</div>`, "pointerdown"],
    ["the inside of a control", `<button><span id="t">Help</span></button>`, "mousedown"],
  ])("a touch on %s stops a named one too", async (_n, html, type) => {
    const f = mountFake({ named: "before", delayMs: 150 });
    document.body.insertAdjacentHTML("beforeend", html);
    f.el.addEventListener("click", () => setTimeout(() => act(document.getElementById("t")!, type), 40));
    expect((await readOptions(run(), f.el)).reason).toBe("more than one list opened");
  });

  it.each([
    ["the page background", "pointerdown"],
    ["a scroll key", "keydown"],
  ])("%s doesn't stop the field being read", async (_n, type) => {
    const unnamed = type === "keydown" ? [{}] : []; // a click may have opened a list: see below
    for (const o of [{ named: "before" as const }, { named: "open" as const, button: true, closes: ["toggle" as const] }, { inside: true }, ...unnamed]) {
      const f = mountFake({ ...o, delayMs: 150 });
      f.el.addEventListener("click", () => setTimeout(() => act(document.body, type), 40), { once: true });
      expect(labels(await readOptions(run(), f.el))).toEqual(YES_NO);
    }
  });

  it.each([
    ["its own list comes later", 350],
    ["its own list never comes", 10_000],
    ["no other list comes", 150],
  ])("after any click, a list that merely appeared is not proven: %s", async (n, delayMs) => {
    const f = mountFake({ delayMs });
    document.body.insertAdjacentHTML("beforeend", `<div id="home">Pick</div>`); // a home-made dropdown, with nothing to tell it by
    const home = mountFake({ options: ["X", "Y"] });
    f.el.addEventListener("click", () => setTimeout(() => (act(document.getElementById("home")!, "pointerdown"), n.startsWith("no") || home.openNow()), 60), { once: true });
    expect(await readOptions(run(), f.el)).toEqual({ options: [], completeness: "unknown", reason: "can't tell which list is its own" });
  });

  it("after a click on the background, later unnamed lists prove nothing; a scroll key changes nothing", async () => {
    const r = run();
    act(document.body, "keydown");
    expect(r.unnamedTimedOut).toBe(false);
    act(document.body, "pointerdown");
    expect(r.unnamedTimedOut).toBe(true);
    expect((await readOptions(r, mountFake().el)).reason).toBe("can't tell which list is its own");
    expect(labels(await readOptions(r, mountFake({ named: "before" }).el))).toEqual(YES_NO);
  });

  it("a dropdown touched before the first read is never read as this one's", async () => {
    const r = run({ listMs: 900 });
    const other = mountFake({ options: ["X", "Y"] });
    const f = mountFake({ delayMs: 500 });
    act(other.el, "pointerdown");
    setTimeout(() => other.openNow(), 150);
    const got = await readOptions(r, f.el);
    expect(got.options).toEqual([]);
    expect(got.reason).toBe("can't tell which list is its own");
  });

  it("a label touched while a list is being closed counts for the next field", async () => {
    const r = run();
    const f = mountFake({ named: "before", closes: ["outside"] });
    const other = mountFake({ options: ["X", "Y"] });
    document.body.insertAdjacentHTML("afterbegin", `<label id="far" for="${other.el.id}">Other</label>`);
    f.el.addEventListener("keydown", () => (act(document.getElementById("far")!, "pointerdown"), setTimeout(() => other.openNow(), 300)), { once: true });
    await readOptions(r, f.el);
    expect(r.unnamedTimedOut).toBe(true);
    const next = mountFake({ delayMs: 250 });
    expect((await readOptions(r, next.el)).options).toEqual([]);
  });

  it.each(["application-filler-review", "application-filler-inline", "application-filler-suggest"])("our own UI (%s) doesn't count", async (id) => {
    const r = run();
    document.body.insertAdjacentHTML("beforeend", `<div id="${id}"><button>Fill</button></div>`);
    const f = mountFake({ delayMs: 150 });
    f.el.addEventListener("click", () => setTimeout(() => act(document.querySelector(`#${id} button`)!, "pointerdown"), 40));
    expect(labels(await readOptions(r, f.el))).toEqual(YES_NO);
    expect(r.unnamedTimedOut).toBe(false);
  });

  it("our own UI's ids are the ones the panel, the inline card and the suggestion card use", () => {
    const ids = ["panel", "inline", "suggestCard"].map((f) => /const HOST_ID = "([^"]+)"/.exec(readFileSync(`${process.cwd()}/src/ui/${f}.ts`, "utf8"))![1]);
    expect([...OWN_UI_IDS].sort()).toEqual(ids.sort());
  });

  it("the watch ends with the Fill", async () => {
    const r = run();
    r.end();
    act(document.body, "pointerdown");
    expect(r.unnamedTimedOut).toBe(false);
    const added = vi.spyOn(document, "addEventListener");
    const removed = vi.spyOn(document, "removeEventListener");
    const types = (s: typeof added) => s.mock.calls.map((c) => c[0]).sort();
    const { fillPage } = await import("../src/core/pipeline.ts");
    await fillPage(document, { profile: sampleProfile(), extras: [], llm: null });
    await fillPage(document, { profile: null as never, extras: [], llm: null }).catch(() => null);
    expect(types(added).length).toBeGreaterThan(0);
    expect(types(removed as unknown as typeof added)).toEqual(types(added));
    vi.restoreAllMocks();
  });

  it.each([0, 20, 60])("a widget that takes the focus back %s ms after closing doesn't stop the next field", async (ms) => {
    const r = run();
    for (let i = 0; i < 5; i++) {
      const f = mountFake({ named: "before", button: true, delayMs: 100, closes: ["escape"] });
      f.el.addEventListener("keydown", () => setTimeout(() => f.el.focus(), ms));
      expect(labels(await readOptions(r, f.el))).toEqual(YES_NO);
    }
  });

  it.each(["pointerdown", "keydown"])("unless the candidate moved it there (%s)", async (type) => {
    const r = run();
    const first = mountFake({ named: "before", button: true });
    await readOptions(r, first.el);
    const f = mountFake({ named: "before", delayMs: 200 });
    // Tab pressed in the widget itself, or a press that opens the other one.
    f.el.addEventListener("click", () => setTimeout(() => (act(f.el, type), first.el.focus()), 40), { once: true });
    expect((await readOptions(r, f.el)).reason).toBe("more than one list opened");
  });

  it("focus moving to a dropdown this Fill never opened still stops it", async () => {
    const r = run();
    const other = mountFake();
    const f = mountFake({ named: "before", delayMs: 150 });
    f.el.addEventListener("click", () => setTimeout(() => other.el.focus(), 40), { once: true });
    expect((await readOptions(r, f.el)).reason).toBe("more than one list opened");
  });

  describe("a dropdown read earlier takes the focus back, and opens its list again", () => {
    /** An unnamed widget that, once closed, takes the focus back and reopens `ms` later, once. */
    function handsBack(o: FakeOptions, ms: number) {
      const f = mountFake({ options: ["X", "Y"], ...o });
      f.el.addEventListener("keydown", () => setTimeout(() => (f.el.focus(), f.openNow()), ms), { once: true });
      return f;
    }

    // Round 4 (ruling A): the next field is opened again once the first one's time is over; its own list never comes.
    it("an input's list is not read as the next field's, and is closed through it", async () => {
      const r = run();
      const first = handsBack({}, 250); // after the next read has begun
      expect(labels(await readOptions(r, first.el))).toEqual(["X", "Y"]);
      await wait(100);
      const next = mountFake({ delayMs: 10_000 });
      expect(await readOptions(r, next.el)).toEqual({ options: [], completeness: "unknown", reason: "its list didn't open" });
      expect(first.lists.length).toBe(0);
      clean(first, next);
    });

    it("the next field is still read when its list is named", async () => {
      const r = run();
      const first = handsBack({}, 250);
      await readOptions(r, first.el);
      await wait(100);
      const next = mountFake({ named: "before", delayMs: 250 });
      expect(labels(await readOptions(r, next.el))).toEqual(YES_NO);
      clean(first, next);
    });

    // Round 4 (ruling A): it is waited out, then the next field is opened again and reads its own list.
    it("a listbox button that only takes the focus back: the next field's unnamed list is read once the button's time is over", async () => {
      const r = run();
      const first = mountFake({ button: true, options: ["X", "Y"] });
      first.el.addEventListener("keydown", () => setTimeout(() => first.el.focus(), 250), { once: true });
      await readOptions(r, first.el);
      await wait(100);
      const next = mountFake({ delayMs: 250 });
      expect(labels(await readOptions(r, next.el))).toEqual(YES_NO);
      expect(first.picks).toEqual([]);
    });
  });

  it("the page is left as it was when the Fill can't even start", async () => {
    const { fillPage } = await import("../src/core/pipeline.ts");
    const spy = vi.spyOn(document, "addEventListener").mockImplementation(() => {
      throw new Error("no listeners");
    });
    await expect(fillPage(document, { profile: sampleProfile(), extras: [], llm: null })).rejects.toThrow("no listeners");
    spy.mockRestore();
    expect(document.documentElement.hasAttribute("data-af-filling")).toBe(false);
  });

  it("a page's forged focus event changes nothing", async () => {
    const f = mountFake({ named: "before", delayMs: 150 });
    const other = mountFake();
    f.el.addEventListener("click", () => setTimeout(() => other.el.dispatchEvent(new FocusEvent("focusin", { bubbles: true })), 40));
    expect(labels(await readOptions(run(), f.el))).toEqual(YES_NO);
  });

  it("focus moving to another dropdown stops it; focus on a plain box doesn't", async () => {
    const f = mountFake({ delayMs: 150 });
    const other = mountFake({ options: ["X", "Y"] });
    f.el.addEventListener("click", () => setTimeout(() => other.el.focus(), 40), { once: true });
    expect((await readOptions(run(), f.el)).reason).toBe("more than one list opened");
    document.body.insertAdjacentHTML("beforeend", `<input id="plain">`);
    const g = mountFake({ named: "before", delayMs: 150 });
    g.el.addEventListener("click", () => setTimeout(() => document.getElementById("plain")!.focus(), 40), { once: true });
    expect(labels(await readOptions(run(), g.el))).toEqual(YES_NO);
  });

  it("events in the widget or the list it names are its own", async () => {
    const f = mountFake({ named: "before", delayMs: 40 });
    f.el.addEventListener("click", () => setTimeout(() => (act(f.el, "keydown"), act(f.lists[0].children[0], "pointerdown")), 80), { once: true });
    expect(labels(await readOptions(run(), f.el))).toEqual(YES_NO);
  });

  it("a page script's events change nothing", async () => {
    const f = mountFake({ named: "before", delayMs: 100 });
    f.el.addEventListener("click", () => setTimeout(() => document.body.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })), 40), { once: true });
    expect(labels(await readOptions(start(), f.el))).toEqual(YES_NO);
  });
});

describe("lists that aren't popups", () => {
  it("a value chip inside a widget is neither its options nor an open list", async () => {
    leavesLists();
    const chip = mountFake({ label: "Languages", delayMs: 10_000 });
    chip.el.insertAdjacentHTML("afterend", `<div role="listbox"><div role="option">English</div></div>`);
    const other = mountFake({ named: "before" });
    const run = start();
    expect(labels(await readOptions(run, other.el))).toEqual(YES_NO);
    expect(await readOptions(run, chip.el)).toEqual({ options: [], completeness: "unknown", reason: "its list didn't open" });
    expect(labels(await readOptions(run, other.el))).toEqual(YES_NO);
  });

  /** jsdom has no layout: give every element a box, except where a style says otherwise. */
  function layout(boxes: (el: Element) => Partial<DOMRect> | null) {
    return vi.spyOn(Element.prototype, "getClientRects").mockImplementation(function (this: Element) {
      const r = { left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 20, ...boxes(this) };
      return [r] as unknown as DOMRectList;
    });
  }
  it.each([
    ["opacity 0", "opacity:0", null],
    ["zero height, clipped", "height:0;overflow:hidden", { height: 0 }],
    ["clip-path", "clip-path:inset(50%)", null],
    ["off the page", "position:absolute;left:-9999px", { left: -9999, right: -9899 }],
  ] as const)("a closed list hidden by %s is closed", async (_n, style, box) => {
    leavesLists();
    document.body.innerHTML = `<div><label for="h">Hidden</label><input role="combobox" id="h" aria-controls="hl"></div><div id="wrap" style="${style}"><ul id="hl" role="listbox"><li role="option">H1</li><li role="option">H2</li></ul></div>`;
    const spy = layout((el) => (el.id === "wrap" || (el.id === "hl" && box && "right" in box) ? box : null));
    try {
      const run = start();
      const other = mountFake({ named: "before" });
      expect(labels(await readOptions(run, other.el))).toEqual(YES_NO);
      const opened = vi.fn(() => ((document.getElementById("wrap")!.style.cssText = ""), spy.mockRestore()));
      const h = document.getElementById("h")!;
      h.addEventListener("click", opened);
      h.addEventListener("keydown", () => (document.getElementById("wrap")!.hidden = true));
      expect(labels(await readOptions(run, h))).toEqual(["H1", "H2"]);
      expect(opened).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
  });

  it("a page list scrolled out of sight at the start was still there before (position decides nothing)", async () => {
    leavesLists();
    document.body.innerHTML = `<ul id="jobs" role="listbox"><li role="option">Analyst</li><li role="option">Trader</li></ul>`;
    let away = true;
    const spy = layout((el) => (el.id === "jobs" && away ? { top: -900, bottom: -800 } : null));
    try {
      const run = start();
      for (const delayMs of [200, 10_000]) {
        away = true;
        const f = mountFake({ delayMs });
        f.el.addEventListener("click", () => (away = false)); // opening scrolls it back into view
        const r = await readOptions(run, f.el);
        expect(labels(r)).toEqual(delayMs === 200 ? YES_NO : []);
      }
    } finally {
      spy.mockRestore();
    }
  });

  it("a page list scrolled away at the start and back since isn't an open list", async () => {
    leavesLists();
    document.body.innerHTML = `<ul id="jobs" role="listbox"><li role="option">Analyst</li></ul>`;
    let away = true;
    const spy = layout((el) => (el.id === "jobs" && away ? { top: -900, bottom: -800 } : null));
    try {
      const run = start();
      away = false;
      expect(labels(await readOptions(run, mountFake({ named: "before" }).el))).toEqual(YES_NO);
    } finally {
      spy.mockRestore();
    }
  });

  it("a page list whose rows had no room at the start was there before too", async () => {
    leavesLists();
    document.body.innerHTML = `<ul id="jobs" role="listbox"><li role="option" class="row">Analyst</li><li role="option" class="row">Trader</li></ul>`;
    let room = false;
    const spy = layout((el) => (el.className === "row" && !room ? { width: 0, height: 0 } : null));
    try {
      const f = mountFake({ delayMs: 10_000 });
      f.el.addEventListener("click", () => (room = true));
      expect((await readOptions(start(), f.el)).options).toEqual([]);
    } finally {
      spy.mockRestore();
    }
  });

  it("a list scrolled away inside its container is still open", async () => {
    leavesLists();
    document.body.innerHTML = `<div id="scroller"><label for="s">Stuck</label><input id="s" role="combobox" aria-controls="sl"></div><div id="inner"></div>`;
    const spy = layout((el) => (el.id === "sl" ? { top: -900, bottom: -800 } : null));
    try {
      const run = start();
      document.getElementById("inner")!.innerHTML = `<ul id="sl" role="listbox"><li role="option">A</li></ul>`;
      document.getElementById("inner")!.scrollTop = 1000;
      expect((await readOptions(run, mountFake({ named: "before" }).el)).reason).toBe("another list stayed open");
    } finally {
      spy.mockRestore();
    }
  });

  it("a list hidden by style inside its widget is read once shown, and closed", async () => {
    document.body.innerHTML = `<div><label for="c">Q</label><div><input id="c" role="combobox"><ul id="cl" role="listbox" style="opacity:0"><li role="option">A</li><li role="option">B</li></ul></div></div>`;
    const list = document.getElementById("cl")!;
    const c = document.getElementById("c")!;
    c.addEventListener("click", () => (list.style.opacity = "1"));
    c.addEventListener("keydown", () => (list.style.opacity = "0"));
    expect(labels(await readOptions(start(), c))).toEqual(["A", "B"]);
    expect(list.style.opacity).toBe("0");
    list.remove();
  });

  it("so is one whose rows had no room (scale(0)), and it is closed again", async () => {
    document.body.innerHTML = `<div><label for="c">Q</label><div><input id="c" role="combobox"><ul id="cl" role="listbox"><li role="option" class="row">A</li><li role="option" class="row">B</li></ul></div></div>`;
    let room = false;
    const spy = layout((el) => (el.className === "row" && !room ? { width: 0, height: 0 } : null));
    const c = document.getElementById("c")!;
    c.addEventListener("click", () => (room = true));
    c.addEventListener("keydown", () => (room = false));
    try {
      expect(labels(await readOptions(start(), c))).toEqual(["A", "B"]);
      expect(room).toBe(false);
    } finally {
      spy.mockRestore();
      document.getElementById("cl")!.remove();
    }
  });

  it.each([
    ["absolute, in an unpositioned box with no height", "height:0;overflow:hidden", "position:absolute", true],
    ["absolute, in a positioned box with no height", "height:0;overflow:hidden;position:relative", "position:absolute", false],
    ["fixed, in a positioned box with no height", "height:0;overflow:hidden;position:relative", "position:fixed", true],
    ["fixed, in an absolute wrapper, in a positioned box with no height", "height:0;overflow:hidden;position:relative", "position:absolute|position:fixed", true],
    ["fixed, in a transformed box with no height", "height:0;overflow:hidden;transform:translateY(1px)", "position:fixed", false],
  ])("%s", async (_n, outer, inner, visible) => {
    leavesLists();
    const [between, own] = inner.includes("|") ? inner.split("|") : ["", inner];
    document.body.innerHTML = `<input role="combobox" id="h" aria-controls="hl"><div id="wrap" style="${outer}"><div style="${between}"><ul id="hl" role="listbox" style="${own}"><li role="option">A</li><li role="option">B</li></ul></div></div>`;
    const spy = layout((el) => (el.id === "wrap" ? { height: 0 } : null));
    try {
      expect(labels(await readOptions(start({ listMs: 100 }), document.getElementById("h")!))).toEqual(visible ? ["A", "B"] : []);
    } finally {
      spy.mockRestore();
    }
  });

  it("a page whose root element has no height clips nothing", async () => {
    leavesLists();
    document.body.innerHTML = `<input role="combobox" id="h" aria-controls="hl"><ul id="hl" role="listbox"><li role="option">A</li></ul>`;
    document.documentElement.style.overflow = "hidden";
    const spy = layout((el) => (el === document.documentElement || el === document.body ? { height: 0 } : null));
    try {
      expect(labels(await readOptions(start({ listMs: 100 }), document.getElementById("h")!))).toEqual(["A"]);
    } finally {
      spy.mockRestore();
      document.documentElement.style.overflow = "";
    }
  });

  it("a list kept off the page inside its widget is closed again, though not read", async () => {
    document.body.innerHTML = `<div><label for="c">Q</label><div><input id="c" role="combobox"><ul id="cl" role="listbox"><li role="option">A</li></ul></div></div>`;
    let off = true;
    const spy = layout((el) => (el.id === "cl" && off ? { left: -9999, right: -9899 } : null));
    const c = document.getElementById("c")!;
    c.addEventListener("click", () => (off = false));
    c.addEventListener("keydown", () => (off = true));
    try {
      const run = start({ listMs: 100 });
      expect((await readOptions(run, c)).options).toEqual([]);
      expect(off).toBe(true);
      expect(labels(await readOptions(run, mountFake({ named: "before" }).el))).toEqual(YES_NO);
    } finally {
      spy.mockRestore();
      document.getElementById("cl")!.remove();
    }
  });

  it("a value chip in a panel that slides into the page isn't an open list", async () => {
    leavesLists();
    document.body.innerHTML = `<div><label for="c">Q</label><div><input id="c" role="combobox"><div id="cl" role="listbox"><div role="option">English</div></div></div></div>`;
    let off = true;
    const spy = layout((el) => (el.id === "cl" && off ? { left: -9999, right: -9899 } : null));
    try {
      const run = start();
      off = false;
      expect(labels(await readOptions(run, mountFake({ named: "before" }).el))).toEqual(YES_NO);
    } finally {
      spy.mockRestore();
    }
  });

  it("options drawn with display:contents are options", async () => {
    leavesLists();
    document.body.innerHTML = `<input role="combobox" id="h" aria-controls="hl"><ul id="hl" role="listbox"><li role="option" style="display:contents"><span>A</span></li><li role="option" style="display:contents">B</li><li role="option" style="display:contents"><span class="none">C</span></li></ul>`;
    const spy = vi.spyOn(Element.prototype, "getClientRects").mockImplementation(function (this: Element) {
      const r = this.className === "none" ? { width: 0, height: 0 } : { left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 20 };
      return ((this as HTMLElement).style.display === "contents" ? [] : [r]) as unknown as DOMRectList;
    });
    try {
      expect(labels(await readOptions(start(), document.getElementById("h")!))).toEqual(["A", "B"]);
    } finally {
      spy.mockRestore();
    }
  });

  it("rows without a box aren't options; rows scrolled out of view still are", async () => {
    leavesLists();
    document.body.innerHTML = `<input role="combobox" id="h" aria-controls="hl"><ul id="hl" role="listbox"><li role="option">A</li><li role="option" class="none">B</li><li role="option" class="far">C</li></ul>`;
    const spy = layout((el) => (el.className === "none" ? { width: 0, height: 0 } : el.className === "far" ? { top: -500, bottom: -480 } : null));
    try {
      expect(labels(await readOptions(start(), document.getElementById("h")!))).toEqual(["A", "C"]);
    } finally {
      spy.mockRestore();
    }
  });
});

describe("leaving a widget as it was", () => {
  it.each(["open", "before"] as const)("a late list that closes only on its own button is closed by that button (named: %s)", async (named) => {
    const run = start({ listMs: 100 });
    const late = mountFake({ button: true, named, delayMs: 330, closes: ["toggle"] });
    expect((await readOptions(run, late.el)).reason).toBe("its list didn't open");
    await wait(120);
    const next = mountFake({ named: "before" });
    expect(labels(await readOptions(run, next.el))).toEqual(YES_NO);
    clean(late, next);
  });

  it("an unnamed list that closes only on its own button is closed by it", async () => {
    const f = mountFake({ button: true, closes: ["toggle"] });
    expect(labels(await readOptions(start(), f.el))).toEqual(YES_NO);
    clean(f);
  });

  it("no Escape is sent to a widget whose list isn't open", async () => {
    const run = start();
    const held = mountFake({ named: "before", delayMs: 10_000, text: "HEC Paris", escapeClears: true });
    const blank = mountFake({ named: "before", delayMs: 10_000 });
    const keys = vi.fn();
    blank.el.addEventListener("keydown", keys);
    await readOptions(run, held.el);
    await readOptions(run, blank.el);
    expect((held.el as HTMLInputElement).value).toBe("HEC Paris");
    expect(keys).not.toHaveBeenCalled();
  });

  it("Escape is sent once, even to a widget that takes a moment to close", async () => {
    const f = mountFake({ named: "before", closes: ["outside"], twin: true });
    const keys = vi.fn();
    f.el.addEventListener("keydown", keys);
    await readOptions(start(), f.el);
    expect(keys).toHaveBeenCalledTimes(1);
    clean(f);
  });

  it("closing an unowned list doesn't send Escape to whatever has the focus", async () => {
    leavesLists();
    const run = start();
    const held = mountFake({ text: "HEC Paris", escapeClears: true });
    const stray = mountFake({ closes: ["outside"] });
    stray.openNow();
    held.el.focus();
    await readOptions(run, mountFake({ named: "before" }).el);
    expect((held.el as HTMLInputElement).value).toBe("HEC Paris");
  });

  it("a button whose list is closed isn't clicked open again because of someone else's list", async () => {
    leavesLists();
    const f = mountFake({ button: true, named: "before", closes: ["toggle", "escape"] });
    const stray = mountFake({ closes: [] });
    f.el.addEventListener("click", () => setTimeout(() => stray.openNow(), 20), { once: true });
    expect(labels(await readOptions(start(), f.el))).toEqual(YES_NO);
    expect([f.opens, f.lists.length]).toEqual([1, 0]);
  });

  it("a late list that only the button of a widget that timed out closes is closed before the next field", async () => {
    const run = start({ listMs: 100 });
    const late = mountFake({ button: true, delayMs: 500, closes: ["toggle"] });
    expect((await readOptions(run, late.el)).reason).toBe("its list didn't open");
    await wait(400);
    expect(late.lists).toHaveLength(1);
    const next = mountFake({ named: "before" });
    expect(labels(await readOptions(run, next.el))).toEqual(YES_NO);
    clean(late, next);
  });

  it("the button of a widget that timed out gets one click, not one per field", async () => {
    leavesLists();
    const run = start({ listMs: 100 });
    const gone = mountFake({ button: true, delayMs: 10_000 });
    await readOptions(run, gone.el);
    const stray = mountFake({ closes: [] });
    stray.openNow();
    for (let i = 0; i < 3; i++) await readOptions(run, mountFake({ named: "before" }).el);
    expect(gone.opens).toBe(2);
  });

  it("what that click opened is closed again", async () => {
    leavesLists();
    const run = start({ listMs: 100, settleMs: 400 });
    const gone = mountFake({ button: true, delayMs: 10_000, closes: ["toggle"] });
    await readOptions(run, gone.el);
    const stray = mountFake({ closes: [] });
    stray.openNow();
    gone.el.addEventListener("click", () => gone.openNow(), { once: true });
    await readOptions(run, mountFake({ named: "before" }).el);
    expect(gone.lists).toHaveLength(0);
    expect(stray.picks).toEqual([]);
  });

  it("a field the candidate stopped didn't time out: its button isn't clicked later", async () => {
    leavesLists();
    const run = start();
    const f = mountFake({ button: true, delayMs: 10_000 });
    const other = mountFake();
    f.el.addEventListener("click", () => setTimeout(() => other.el.focus(), 40), { once: true });
    expect((await readOptions(run, f.el)).reason).toBe("more than one list opened");
    const stray = mountFake({ closes: [] });
    stray.openNow();
    await readOptions(run, mountFake({ named: "before" }).el);
    expect(f.opens).toBe(1);
  });

  it("closing an unowned list doesn't send Escape to the next widget, which isn't open", async () => {
    leavesLists();
    const run = start();
    const stray = mountFake({ closes: [] });
    stray.openNow();
    const next = mountFake({ named: "before" });
    const keys = vi.fn();
    next.el.addEventListener("keydown", keys);
    await readOptions(run, next.el);
    expect(keys).not.toHaveBeenCalled();
  });
});

describe("options that look like something else", () => {
  it("'Search' is an option like any other", async () => {
    const f = mountFake({ named: "before", options: ["Search", "Referral"] });
    expect(await readOptions(start(), f.el)).toMatchObject({ options: [{ label: "Search" }, { label: "Referral" }], completeness: "complete" });
  });

  it("'Loading bay' is an option too, though it may mean the list isn't whole", async () => {
    const f = mountFake({ named: "before", options: ["Loading bay", "Referral"] });
    expect(await readOptions(start(), f.el)).toMatchObject({ options: [{ label: "Loading bay" }, { label: "Referral" }], completeness: "partial" });
  });

  it.each(["Loading…", "Loading results"])("%s beside a fixed row: the rest is waited for", async (first) => {
    const f = mountFake({ named: "before", options: [first, "Other"] });
    setTimeout(() => {
      f.lists[0].children[0].textContent = "A";
      f.lists[0].children[0].insertAdjacentHTML("afterend", `<div role="option">B</div>`);
    }, 250);
    expect(await readOptions(start(), f.el)).toMatchObject({ options: [{ label: "A" }, { label: "B" }, { label: "Other" }], completeness: "complete" });
  });

  it("a disabled loading row is waited for like any other", async () => {
    const f = mountFake({ named: "before", options: ["Loading…", "Other"], disabled: ["Loading…"] });
    setTimeout(() => {
      f.lists[0].children[0].replaceWith(...["A", "B"].map((t) => Object.assign(document.createElement("div"), { textContent: t, role: "option" })));
    }, 250);
    expect(await readOptions(start(), f.el)).toMatchObject({ options: [{ label: "A" }, { label: "B" }, { label: "Other" }], completeness: "complete" });
  });

  it("a last row that loads more makes the list partial", async () => {
    const f = mountFake({ named: "before", options: ["A", "B", "Loading more…"] });
    expect(await readOptions(start(), f.el)).toMatchObject({ options: [{ label: "A" }, { label: "B" }], completeness: "partial" });
  });
});

let tolerated = false;
/** The case is about a list the engine can't close, or one that was on the page all along. */
const leavesLists = () => (tolerated = true);

// "After every case": nothing open, nothing clicked, no text left. Cases add their own checks.
afterEach(() => {
  const open = openListCount();
  const picks = fakes.flatMap((f) => f.picks);
  const texts = fakes.filter((f) => f.el instanceof HTMLInputElement && (f.el as HTMLInputElement).value !== f.text).map((f) => f.el.id);
  const ok = tolerated;
  runs.splice(0).forEach((r) => r.end());
  tolerated = false;
  document.body.innerHTML = "";
  fakes.length = 0;
  expect(picks).toEqual([]);
  expect(texts).toEqual([]);
  if (!ok) expect(open).toBe(0);
});
