// Event orders that could put a choice nobody asked for on the page, or report one that isn't there.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { choose, readOptions, settle, startRun, type ChoiceRun, type ChoiceTimings, type RunOptions } from "../src/core/choice.ts";
import { extractFields, type FieldDescriptor } from "../src/core/fields.ts";
import { applyAssignments } from "../src/core/fill.ts";
import { matchChoice } from "../src/core/match.ts";
import { buildReview, clearSession } from "../src/core/review.ts";
import type { Assignment } from "../src/core/ruleMatcher.ts";
import { fakes, mountFake } from "./fakes.ts";

const T: ChoiceTimings = { listMs: 400, stableMs: 40, keepMs: 300, settleMs: 160, probeBudgetMs: 20_000, chooseMs: 6000 };
const runs: ChoiceRun[] = [];
const start = (t: Partial<ChoiceTimings> = {}, o: RunOptions = {}) => {
  const run = startRun(document, { ...T, ...t }, o);
  runs.push(run);
  return run;
};
const reason = async (p: ReturnType<typeof choose>) => {
  const r = await p;
  return r.ok ? `chose ${r.label}` : r.reason;
};
const trusted = new WeakSet<Event>();
const watched = (t: Partial<ChoiceTimings> = {}) => start(t, { isUserEvent: (e) => trusted.has(e) });
const act = (el: Element, type = "pointerdown") => {
  const e = type.startsWith("key") ? new KeyboardEvent(type, { key: "a", bubbles: true }) : new MouseEvent(type, { bubbles: true });
  trusted.add(e);
  el.dispatchEvent(e);
};
const input = (id: string) => document.getElementById(id) as HTMLInputElement;
const ticked = () => [...document.querySelectorAll<HTMLInputElement>("input:checked")].map((i) => i.value);

const REPLACED = "the page replaced this field";
const TOUCHED = "you used the page meanwhile";

/** What a test's page does late or on changes ends with the test. */
let page = new AbortController();
const later = (f: () => void, ms: number) => {
  const { signal } = page;
  setTimeout(() => signal.aborted || f(), ms);
};
const onChange = (f: () => void, subtree = false) => {
  const o = new MutationObserver(f);
  o.observe(document.body, { childList: true, subtree });
  page.signal.addEventListener("abort", () => o.disconnect());
};

beforeEach(() => {
  page = new AbortController();
  document.body.innerHTML = "";
  fakes.length = 0;
});
afterEach(() => {
  page.abort();
  runs.splice(0).forEach((r) => r.end());
  clearSession();
  vi.restoreAllMocks();
});

/** Read the page, let `between` happen, then apply answers given by label. */
async function apply(answers: Record<string, Assignment["value"]>, o: { run?: ChoiceRun; between?: () => void; more?: Partial<Assignment> } = {}) {
  const run = o.run ?? start();
  const fields = extractFields(document);
  const of = (label: string) => fields.find((f) => f.label === label)!;
  const assignments: Assignment[] = Object.entries(answers).map(([label, v]) => ({ fieldId: of(label).id, value: v, source: "llm", origin: "cv", confidence: "high", ...o.more }));
  o.between?.();
  const result = await applyAssignments(document, fields, assignments, null, undefined, run);
  const items = buildReview(fields, assignments, result);
  const labelOf = (id: string) => fields.find((f: FieldDescriptor) => f.id === id)!.label;
  return {
    result,
    filled: result.filled.map(labelOf),
    item: (label: string) => items.find((i) => i.fieldId === of(label).id),
    why: (label: string) => result.skipped.find((s) => s.fieldId === of(label).id)?.reason,
    changed: result.changed.map((c) => ({ ...c, fieldId: labelOf(c.fieldId), by: c.by && labelOf(c.by) })),
    id: (label: string) => of(label).id,
  };
}

const group = (type: string, options = ["Yes", "No"], legend = "Auth") =>
  `<fieldset id="fs"><legend>${legend}</legend>${options.map((o) => `<div id="row-${o}"><input type="${type}" id="i-${o}" name="q" value="${o}"><label for="i-${o}">${o}</label></div>`).join("")}</fieldset>`;
/** The page draws an element again: a copy without our tag. */
function redraw(el: Element): HTMLElement {
  const copy = el.cloneNode(true) as HTMLElement;
  [copy, ...copy.querySelectorAll("*")].forEach((n) => n.getAttributeNames().filter((a) => a.startsWith("data-af-")).forEach((a) => n.removeAttribute(a)));
  el.replaceWith(copy);
  return copy;
}

describe("P1: an element stands for its option only while it still does", () => {
  it.each(["radio", "checkbox"])("%s: one input of the group drawn again before the Fill", async (type) => {
    document.body.innerHTML = group(type);
    const r = await apply({ Auth: "Yes" }, { between: () => redraw(input("i-Yes")) });
    expect([ticked(), r.filled, r.why("Auth")]).toEqual([[], [], REPLACED]);
  });

  it.each(["radio", "checkbox"])("%s: the other input of the group drawn again: no longer the group that was read", async (type) => {
    document.body.innerHTML = group(type);
    const r = await apply({ Auth: "Yes" }, { between: () => redraw(input("i-No")) });
    expect([ticked(), r.filled, r.why("Auth")]).toEqual([[], [], REPLACED]);
  });

  it.each(["radio", "checkbox"])("%s: the rows change places", async (type) => {
    document.body.innerHTML = group(type);
    const r = await apply({ Auth: "Yes" }, { between: () => document.getElementById("row-Yes")!.before(document.getElementById("row-No")!) });
    expect(["", "Yes"]).toContain(ticked().join());
    expect(r.filled).toEqual(ticked().length ? ["Auth"] : []);
    if (!ticked().length) expect(r.why("Auth")).toBe(REPLACED);
  });

  it.each(["radio", "checkbox"])("%s inputs that all say 'on' change places", async (type) => {
    document.body.innerHTML = `<fieldset><legend>Auth</legend><label id="a"><input type="${type}" name="q" id="y"> Yes</label><label id="b"><input type="${type}" name="q" id="n"> No</label></fieldset>`;
    const r = await apply({ Auth: "Yes" }, { between: () => document.getElementById("a")!.before(document.getElementById("b")!) });
    expect(input("n").checked).toBe(false);
    expect(r.filled).toEqual(input("y").checked ? ["Auth"] : []);
  });

  it("radio: the labels change places and the inputs stay", async () => {
    document.body.innerHTML = group("radio");
    const r = await apply({ Auth: "Yes" }, { between: () => [["Yes", "No"], ["No", "Yes"]].forEach(([of, to]) => (document.querySelector(`label[for="i-${of}"]`)!.textContent = to)) });
    expect([ticked(), r.filled]).toEqual([[], []]);
  });

  it("buttons of a pressed group change places", async () => {
    document.body.innerHTML = `<div><label for="x">Auth</label><div id="g"><button type="button" aria-pressed="false">Yes</button><button type="button" aria-pressed="false">No</button><input type="checkbox" name="x" id="x" style="display:none"></div></div>`;
    document.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => b.setAttribute("aria-pressed", "true")));
    const fields = extractFields(document);
    const f = fields.find((x) => x.kind === "radio");
    if (!f) return;
    const [yes, no] = document.querySelectorAll("button");
    yes.before(no);
    const r = await applyAssignments(document, fields, [{ fieldId: f.id, value: "Yes", source: "llm" }], null, undefined, start());
    expect(no.getAttribute("aria-pressed")).toBe("false");
    expect(r.filled).toEqual(yes.getAttribute("aria-pressed") === "true" ? [f.id] : []);
  });

  it("a native select whose options changed places, or were exchanged", async () => {
    const select = (html: string) => `<label for="s">Auth</label><select id="s">${html}</select>`;
    document.body.innerHTML = select(`<option value="">-</option><option value="1">Yes</option><option value="2">No</option>`);
    const moved = await apply({ Auth: "Yes" }, { between: () => (document.querySelector("select")!.innerHTML = `<option value="">-</option><option value="2">No</option><option value="1">Yes</option>`) });
    expect([document.querySelector("select")!.selectedOptions[0].textContent, moved.filled]).toEqual(["Yes", ["Auth"]]);
    document.body.innerHTML = select(`<option value="">-</option><option value="1">Yes</option><option value="2">No</option>`);
    const swapped = await apply({ Auth: "Yes" }, { between: () => (document.querySelector("select")!.innerHTML = `<option value="">-</option><option value="1">No</option><option value="2">Yes</option>`) });
    expect([document.querySelector("select")!.value, swapped.filled, swapped.why("Auth")]).toEqual(["", [], REPLACED]);
  });

  it("a native select that repeats a value is chosen from by its option (M7)", async () => {
    document.body.innerHTML = `<label for="s">Size</label><select id="s"><option value="">-</option><option value="x">Yes</option><option value="x">No</option></select>`;
    const r = await apply({ Size: "No" });
    expect([document.querySelector("select")!.selectedOptions[0].textContent, r.filled]).toEqual(["No", ["Size"]]);
  });

  it("a radio group drawn again, blank, after it was filled", async () => {
    document.body.innerHTML = group("radio");
    mountFake({ label: "Country", options: ["Spain"], onPick: () => (document.getElementById("fs")!.innerHTML = group("radio").replace(/^<fieldset[^>]*>|<\/fieldset>$/g, "")) });
    const r = await apply({ Auth: "Yes", Country: "Spain" });
    expect([ticked(), r.filled, r.why("Auth")]).toEqual([[], ["Country"], REPLACED]);
    expect(r.item("Auth")?.status).toBe("needs");
  });

  it("a select and a text box without id or name, drawn again blank", async () => {
    document.body.innerHTML = `<div id="a"><label>State <select><option value="">-</option><option>Ohio</option></select></label></div><div id="b"><label>Region <input></label></div>`;
    const country = mountFake({
      label: "Country", options: ["Spain"], onPick: () => {
        redraw(document.querySelector("select")!);
        (redraw(document.querySelector("#b input")!) as HTMLInputElement).value = "";
      },
    });
    const fields = extractFields(document);
    const id = (kind: string) => fields.find((f) => f.kind === kind)!.id;
    const answers = [["select", "Ohio"], ["text", "Nord"], ["combobox", "Spain"]].map(([kind, value]) => ({ fieldId: id(kind), value, source: "llm" as const }));
    const r = await applyAssignments(document, fields, answers, null, undefined, start());
    expect(country.picks).toEqual(["Spain"]);
    expect(r.filled).toEqual([id("combobox")]);
    expect(r.skipped).toEqual([id("select"), id("text")].map((fieldId) => ({ fieldId, reason: REPLACED })));
  });

  it("a filled checkbox, date and text the page empties later aren't filled", async () => {
    document.body.innerHTML = `<label><input type="checkbox" id="c" name="c"> Agree</label><label for="d">Start</label><input id="d" type="date"><label for="t">Town</label><input id="t">`;
    mountFake({ label: "Country", options: ["Spain"], onPick: () => ((input("c").checked = false), (input("d").value = ""), (input("t").value = "")) });
    const r = await apply({ Agree: "true", Start: "2026-01-05", Town: "Lille", Country: "Spain" });
    expect(r.filled).toEqual(["Country"]);
    expect(r.changed.map((c) => c.fieldId).sort()).toEqual(["Agree", "Start", "Town"]);
  });

  it("a text the page rewrites at once is reported as the page shows it", async () => {
    document.body.innerHTML = `<label for="t">Town</label><input id="t">`;
    input("t").addEventListener("change", () => (input("t").value = "LILLE"));
    const r = await apply({ Town: "Lille" });
    expect(r.result.shown[r.id("Town")]).toBe("LILLE");
  });

  it("an ARIA input drawn again with its choice is still filled (M3)", async () => {
    const one = mountFake({ label: "One", named: "before" });
    mountFake({
      label: "Two", named: "before", onPick: () => {
        const copy = redraw(one.el) as HTMLInputElement;
        copy.value = value(one.el);
      },
    });
    const value = (el: HTMLElement) => (el as HTMLInputElement).value;
    const r = await apply({ One: "Yes", Two: "Yes" });
    expect([document.querySelector("input")!.value, r.filled]).toEqual(["Yes", ["One", "Two"]]);
  });
});

/** A search box whose body-level list no attribute names; its results come however late, whatever was closed. */
function lateSearch(o: { id?: string; cleared?: string[]; resultsMs: number | ((n: number) => number); results: string[] | ((n: number) => string[]); opens?: string[]; opensMs?: number; note?: "body" | "box" }) {
  const box = document.createElement("div");
  box.innerHTML = `<label for="ls">School</label><div><input id="ls" role="combobox"></div>`;
  document.body.append(box);
  const el = box.querySelector("input")!;
  if (o.id) el.setAttribute("aria-controls", o.id);
  const clicked: string[] = [];
  let n = 0;
  const clear = () => document.querySelectorAll(".late").forEach((x) => x.remove());
  const show = (texts: string[]) => {
    clear();
    const list = Object.assign(document.createElement("ul"), { className: "late virtual" });
    list.setAttribute("role", "listbox");
    if (o.id) list.id = o.id;
    for (const t of texts) {
      const li = Object.assign(document.createElement("li"), { textContent: t });
      li.setAttribute("role", "option");
      li.addEventListener("click", () => (clicked.push(t), (el.value = t), clear()));
      list.append(li);
    }
    document.body.append(list);
  };
  if (o.opens) el.addEventListener("click", () => later(() => show(o.opens!), o.opensMs ?? 0));
  el.addEventListener("input", () => {
    if (!el.value && o.cleared) later(() => show(o.cleared!), 1500);
    if (!el.value) return;
    const k = ++n;
    if (o.note) {
      clear();
      (o.note === "body" ? document.body : box).append(Object.assign(document.createElement("div"), { className: "late no-results", textContent: "No results" }));
    }
    later(() => show(typeof o.results === "function" ? o.results(k) : o.results), typeof o.resultsMs === "function" ? o.resultsMs(k) : o.resultsMs);
  });
  el.addEventListener("keydown", (e) => e.key === "Escape" && clear());
  document.addEventListener("mousedown", (e) => !box.contains(e.target as Node) && clear(), { signal: page.signal });
  return { el, clicked };
}

describe("P2: after a give-up, a list that merely appears is nobody's", () => {
  /** The first field gives up, the next one waits long for its own list meanwhile. */
  async function thenB(run: ChoiceRun, first: Promise<string>, clicked: string[], answer = "Yes", o: { delayMs?: number; options?: string[] } = {}) {
    const a = await first;
    run.t.listMs = 3000;
    const b = mountFake({ label: "B", delayMs: 60_000, ...o });
    const got = await reason(choose(run, b.el, [answer]));
    expect(clicked).toEqual([]);
    expect(b.picks).toEqual([]);
    expect(got.startsWith("chose")).toBe(false);
    return a;
  }

  it.each(["body", "box"] as const)("(a) a 'No results' note in the %s before the results", async (note) => {
    const run = start();
    const a = lateSearch({ note, resultsMs: 1800, results: ["Yes", "No"] });
    await thenB(run, reason(choose(run, a.el, ["Bocconi"])), a.clicked);
  }, 20_000);

  it("(b) an unrelated 'no results' elsewhere on the page", async () => {
    document.body.innerHTML = `<div class="jobs-no-results">No other jobs</div>`;
    const run = start();
    const a = lateSearch({ resultsMs: 1800, results: ["Yes", "No"] });
    await thenB(run, reason(choose(run, a.el, ["Bocconi"])), a.clicked);
  }, 20_000);

  it("(c) the second query's results", async () => {
    const run = start();
    const a = lateSearch({ opens: ["Aalto", "Bocconi"], resultsMs: (n) => (n === 1 ? 50 : 1800), results: (n) => (n === 1 ? ["Cass", "Duke"] : ["Yes", "No"]) });
    await thenB(run, reason(choose(run, a.el, ["Essex Business"])), a.clicked);
  }, 20_000);

  it("(c2) the first query's results, when the second one was answered", async () => {
    const run = start();
    const a = lateSearch({ opens: ["Aalto", "Bocconi"], resultsMs: (n) => (n === 1 ? 2400 : 30), results: (n) => (n === 1 ? ["Yes", "No"] : ["Cass", "Duke"]) });
    await thenB(run, reason(choose(run, a.el, ["Essex Business"])), a.clicked);
  }, 20_000);

  it("(c3) even when that second answer was chosen from", async () => {
    const run = start();
    const a = lateSearch({ opens: ["Aalto", "Bocconi"], resultsMs: (n) => (n === 1 ? 2400 : 30), results: (n) => (n === 1 ? ["Yes", "No"] : ["Essex Business", "Essex Law"]) });
    expect(await reason(choose(run, a.el, ["Essex Business"]))).toBe("chose Essex Business");
    run.t.listMs = 3000;
    const b = mountFake({ label: "B", delayMs: 60_000 });
    expect((await choose(run, b.el, ["Yes"])).ok).toBe(false);
    expect(a.clicked).toEqual(["Essex Business"]);
  }, 20_000);

  it("(d) the opening's own list, when the search was answered without a match", async () => {
    const run = start();
    const a = lateSearch({ opens: ["Yes", "No"], opensMs: 2600, resultsMs: 20, results: ["Aalto"] });
    await thenB(run, reason(choose(run, a.el, ["Bocconi"])), a.clicked);
  }, 20_000);

  it("(e) a typeahead whose list has a fixed row", async () => {
    document.body.innerHTML = `<div><label for="loc">Current location</label><input id="loc" type="text"><ul class="suggestions" style="display:none"><li role="option">Use my location</li></ul></div>`;
    const el = input("loc");
    const ul = document.querySelector("ul")!;
    const clicked: string[] = [];
    el.addEventListener("focus", () => (ul.style.display = ""));
    el.addEventListener("blur", () => ul.children.length === 1 && (ul.style.display = "none"));
    el.addEventListener("input", () => later(() => {
      ul.style.display = "";
      ul.innerHTML = `<li role="option">Singapore</li><li role="option">Spain</li>`;
      ul.querySelectorAll("li").forEach((l) => l.addEventListener("click", () => (clicked.push(l.textContent!), (el.value = l.textContent!))));
    }, 1500), { once: true });
    const run = start();
    await thenB(run, reason(choose(run, el, ["Paris, France"])), clicked, "Spain");
  }, 20_000);

  it("(d2) the opening's own list, when the search found the option", async () => {
    const run = start();
    const a = lateSearch({ opens: ["Yes", "No"], opensMs: 2600, resultsMs: 20, results: ["Bocconi", "Aalto"] });
    expect(await reason(choose(run, a.el, ["Bocconi"]))).toBe("chose Bocconi");
    run.t.listMs = 3000;
    const b = mountFake({ label: "B", delayMs: 60_000 });
    expect((await choose(run, b.el, ["Yes"])).ok).toBe(false);
    expect([a.clicked, b.picks]).toEqual([["Bocconi"], []]);
  }, 20_000);

  it("(f) what comes of clearing the text a widget kept after its choice", async () => {
    document.body.innerHTML = `<label id="l">City</label><div class="select__container"><div class="select__control"><div class="select__value-container"><input id="c" role="combobox" aria-labelledby="l"></div></div></div>`;
    const clicked: string[] = [];
    const close = () => document.querySelector("body > [role=listbox]")?.remove();
    const show = (texts: string[]) => {
      close();
      const list = Object.assign(document.createElement("div"), { role: "listbox" });
      for (const t of texts) {
        const row = Object.assign(document.createElement("div"), { role: "option", textContent: t });
        row.addEventListener("click", () => {
          clicked.push(t);
          close();
          input("c").insertAdjacentHTML("beforebegin", `<div class="select__single-value">${t}</div>`);
        });
        list.append(row);
      }
      document.body.append(list);
    };
    input("c").addEventListener("input", () => (input("c").value ? show(["London"]) : later(() => show(["Yes", "No"]), 1500)));
    document.querySelector(".select__control")!.addEventListener("mousedown", () => show(["Paris"]));
    input("c").addEventListener("keydown", (e) => e.key === "Escape" && close());
    const run = start();
    // Not a whole list, so it is searched.
    onChange(() => document.querySelectorAll("body > [role=listbox]").forEach((l) => (l.className = "virtual")));
    expect(await reason(choose(run, input("c"), ["London"]))).toBe("chose London");
    expect(input("c").value).toBe("");
    run.t.listMs = 3000;
    const b = mountFake({ label: "B", delayMs: 60_000 });
    expect((await choose(run, b.el, ["Yes"])).ok).toBe(false);
    expect([clicked, b.picks]).toEqual([["London"], []]);
  }, 20_000);

  it("(i) the results of a search that was stopped, though its first list was read", async () => {
    const run = start();
    const elsewhere = mountFake({ label: "Elsewhere" });
    const a = lateSearch({ opens: ["Aalto", "Bocconi"], resultsMs: 1500, results: ["Yes", "No"] });
    a.el.addEventListener("input", () => later(() => elsewhere.el.focus(), 60), { once: true }); // a page script
    await thenB(run, reason(choose(run, a.el, ["Essex Business"])), a.clicked);
  }, 20_000);

  it("(j) what comes of clearing the query of an answered search that fits two", async () => {
    const run = start();
    const a = lateSearch({ opens: ["Aalto", "Bocconi"], resultsMs: 20, results: ["Essex", "Essex"], cleared: ["Yes", "No"] });
    expect(await thenB(run, reason(choose(run, a.el, ["Essex"])), a.clicked)).toBe("two options match");
  }, 20_000);

  it("(g2) two in doubt: neither takes a list that appears", async () => {
    const run = start({ listMs: 150 });
    const a = mountFake({ label: "A", delayMs: 3000 });
    const c = mountFake({ label: "C", delayMs: 60_000 });
    expect((await choose(run, a.el, ["Maybe"])).ok).toBe(false);
    expect((await choose(run, c.el, ["Maybe"])).ok).toBe(false);
    run.t.listMs = 4000;
    expect((await choose(run, c.el, ["Yes"])).ok).toBe(false);
    expect([a.picks, c.picks]).toEqual([[], []]);
  }, 20_000);

  it("(g) a widget in doubt may still take its own list, until another is in doubt too", async () => {
    const run = start({ listMs: 150 });
    const a = mountFake({ label: "A", delayMs: 60_000 });
    expect((await choose(run, a.el, ["Yes"])).ok).toBe(false);
    a.el.addEventListener("click", () => a.openNow());
    expect(await reason(choose(run, a.el, ["Yes"]))).toBe("chose Yes");
    const c = mountFake({ label: "C", delayMs: 60_000 });
    expect((await choose(run, c.el, ["Yes"])).ok).toBe(false);
    expect(await reason(choose(run, a.el, ["No"]))).toBe("can't tell which list is its own");
    expect([a.picks, c.picks]).toEqual([["Yes"], []]);
  });

  it("(h) nor once the candidate touched the page", async () => {
    const run = watched({ listMs: 150 });
    const a = mountFake({ label: "A", delayMs: 60_000 });
    expect((await choose(run, a.el, ["Yes"])).ok).toBe(false);
    act(document.body);
    a.el.addEventListener("click", () => a.openNow());
    expect(await reason(choose(run, a.el, ["Yes"]))).toBe("can't tell which list is its own");
    expect(a.picks).toEqual([]);
  });

  it.each([["", ""], [" while the page says 'no results' of something else", `<div class="jobs-no-results">No other jobs</div>`]])("a search prompt that gives up before its results come%s", async (_n, more) => {
    document.body.innerHTML = `${more}<div><label for="p">Country</label><div data-uxi-widget-type="multiselect" data-automation-id="multiSelectContainer"><input id="p" data-uxi-widget-type="selectinput"></div></div>`;
    const clicked: string[] = [];
    input("p").addEventListener("keydown", (e) => e.key === "Enter" && later(() => {
      const list = Object.assign(document.createElement("div"), { role: "listbox" });
      list.innerHTML = `<div role="option">Yes</div><div role="option">No</div>`;
      list.addEventListener("click", (ev) => clicked.push((ev.target as Element).textContent!));
      document.body.append(list);
    }, 2500));
    const run = start();
    await thenB(run, reason(choose(run, input("p"), ["Portugal"])), clicked);
  }, 30_000);
});

describe("P3: a list two widgets name is proven by neither's name", () => {
  const share = (...els: HTMLElement[]) => els.forEach((e) => e.setAttribute("aria-controls", "lb"));

  it("another's list that stays open", async () => {
    const a = mountFake({ label: "A", closes: [] });
    const b = mountFake({ label: "B", delayMs: 60_000 });
    share(a.el, b.el);
    a.openNow();
    a.lists[0].id = "lb";
    expect(await reason(choose(start(), b.el, ["Yes"]))).toBe("another list stayed open");
    expect([a.picks, b.picks]).toEqual([[], []]);
  });

  it("another's late list", async () => {
    const run = start({ listMs: 300 });
    const a = mountFake({ label: "A", delayMs: 1300 });
    const b = mountFake({ label: "B", delayMs: 60_000 });
    share(a.el, b.el);
    onChange(() => [...a.lists, ...b.lists].forEach((l) => (l.id = "lb")));
    expect((await choose(run, a.el, ["Maybe"])).ok).toBe(false);
    run.t.listMs = 3000;
    expect((await choose(run, b.el, ["Yes"])).ok).toBe(false);
    expect([a.picks, b.picks, (a.el as HTMLInputElement).value]).toEqual([[], [], ""]);
  }, 20_000);

  it("another's late results, though its first list was seen under that name", async () => {
    const run = start();
    const a = lateSearch({ id: "lb", opens: ["Aalto", "Bocconi"], resultsMs: 2000, results: ["Yes", "No"] });
    const b = mountFake({ label: "B", delayMs: 60_000 });
    share(b.el);
    expect((await choose(run, a.el, ["Essex Business"])).ok).toBe(false);
    run.t.listMs = 3000;
    expect((await choose(run, b.el, ["Yes"])).ok).toBe(false);
    expect([a.clicked, b.picks]).toEqual([[], []]);
  }, 20_000);

  it("a list inside its own widget is still its own", async () => {
    const a = mountFake({ label: "A", inside: true });
    const b = mountFake({ label: "B", inside: true });
    share(a.el, b.el);
    onChange(() => [...a.lists, ...b.lists].forEach((l) => (l.id = "lb")), true);
    expect(await reason(choose(start(), b.el, ["Yes"]))).toBe("chose Yes");
    expect(a.picks).toEqual([]);
  });

  it("with nothing in doubt, the one that appears is taken", async () => {
    const a = mountFake({ label: "A" });
    const b = mountFake({ label: "B" });
    share(a.el, b.el);
    onChange(() => [...a.lists, ...b.lists].forEach((l) => (l.id = "lb")));
    expect(await reason(choose(start(), b.el, ["Yes"]))).toBe("chose Yes");
    expect([a.picks, b.picks]).toEqual([[], ["Yes"]]);
  });
});

describe("P4: after a choice, nothing typed and no list is left", () => {
  function select(id: string, options: string[], o: { pinned?: boolean; menuStays?: boolean; keepsText?: boolean; portal?: boolean; extra?: string } = {}) {
    const box = document.createElement("div");
    box.innerHTML = `<label id="l${id}">Skills (select all that apply)</label><div class="select__container"><div class="select__control"><div class="select__value-container"><input id="${id}" role="combobox" aria-labelledby="l${id}"></div></div></div>`;
    document.body.append(box);
    const el = box.querySelector("input")!;
    const chosen: string[] = [];
    let menu: HTMLElement | null = null;
    let query = "";
    const close = () => (menu?.remove(), (menu = null));
    const chip = (t: string) => {
      const c = Object.assign(document.createElement("div"), { className: "select__multi-value" });
      c.innerHTML = `<div class="select__multi-value__label">${t}</div>`;
      el.before(c);
    };
    const draw = () => {
      if (o.pinned && !el.value) query ||= "-";
      else query = el.value;
      close();
      if (!query) return;
      menu = Object.assign(document.createElement("div"), { className: "menu" });
      const list = o.portal ? Object.assign(document.createElement("div"), { className: "menu-list" }) : menu;
      if (o.portal) menu.append(list);
      list.setAttribute("role", "listbox");
      for (const t of options.filter((x) => x.toLowerCase().includes(query.toLowerCase()))) {
        const row = Object.assign(document.createElement("div"), { role: "option", textContent: t });
        row.addEventListener("click", () => {
          chosen.push(t);
          chip(t);
          if (o.extra) chip(o.extra);
          if (!o.keepsText) el.value = "";
          if (o.menuStays) draw();
          else close();
        });
        list.append(row);
      }
      document.body.append(menu);
    };
    el.addEventListener("input", draw);
    el.addEventListener("keydown", (e) => e.key === "Escape" && close());
    document.addEventListener("mousedown", (e) => menu && box.isConnected && !box.contains(e.target as Node) && !menu.contains(e.target as Node) && close(), { signal: page.signal });
    return { el, chosen };
  }
  const LABEL = "Skills (select all that apply)";
  const menus = () => document.querySelectorAll(".menu").length;

  it.each([
    ["keeps its query", { keepsText: true }],
    ["keeps its query and its menu", { keepsText: true, menuStays: true }],
    ["keeps its query and its menu, in a wrapper", { keepsText: true, menuStays: true, portal: true }],
    ["keeps its menu, filtered, without the query", { menuStays: true, pinned: true }],
    ["keeps its menu, filtered, in a wrapper", { menuStays: true, pinned: true, portal: true }],
  ])("a multi-select that %s", async (_n, o) => {
    const s = select("m", ["Python", "Excel"], o);
    const r = await apply({ [LABEL]: ["Python", "Excel"] }, { more: { all: true } });
    expect([s.chosen, s.el.value, menus()]).toEqual([["Python", "Excel"], "", 0]);
    expect([r.filled, r.result.shown[r.id(LABEL)], r.result.notes[r.id(LABEL)]]).toEqual([[LABEL], "Python, Excel", undefined]);
  });

  it("a Workday prompt that keeps its query", async () => {
    document.body.innerHTML = `<div><label for="p">Country</label><div data-uxi-widget-type="multiselect" data-automation-id="multiSelectContainer"><input id="p" data-uxi-widget-type="selectinput"><ul role="listbox" data-automation-id="selectedItemList"></ul></div></div>`;
    const el = input("p");
    let list: HTMLElement | null = null;
    const close = () => (list?.remove(), (list = null));
    el.addEventListener("keydown", (e) => {
      if (e.key === "Escape") close();
      if (e.key !== "Enter") return;
      close();
      list = Object.assign(document.createElement("div"), { role: "listbox" });
      for (const t of ["Portugal", "Spain"].filter((x) => x.includes(el.value))) {
        const row = Object.assign(document.createElement("div"), { role: "option", textContent: t });
        row.addEventListener("click", () => (document.querySelector("ul")!.innerHTML = `<li><div role="option" data-automation-id="selectedItem">${t}</div></li>`));
        list.append(row);
      }
      document.body.append(list);
    });
    document.addEventListener("mousedown", (e) => e.target !== el && !list?.contains(e.target as Node) && close(), { signal: page.signal });
    expect(await reason(choose(start(), el, ["Portugal"]))).toBe("chose Portugal");
    expect([el.value, document.querySelectorAll("body > [role=listbox]").length]).toEqual(["", 0]);
  });

  it("a give-up clears the query before the list closes (M8)", async () => {
    const f = mountFake({ label: "City", search: "only", options: ["London Bridge", "Londonderry"], closes: ["outside"] });
    f.el.addEventListener("blur", () => (f.el as HTMLInputElement).value && f.lists.length && (f.value = "London Bridge"));
    await apply({ City: "London" });
    expect([f.value, (f.el as HTMLInputElement).value]).toEqual(["", ""]);
  });

  it("a choice that brings another, unasked one is to check (M6)", async () => {
    select("m", ["Python", "Excel"], { extra: "Cobol" });
    const r = await apply({ [LABEL]: ["Python"] }, { more: { all: true } });
    expect(r.item(LABEL)?.status).toBe("check");
    expect(r.item(LABEL)?.reason).toContain("Cobol");
  });
});

describe("ends of a Fill", () => {
  it("a popup that only says it found nothing is closed too", async () => {
    document.body.innerHTML = `<label for="c">City</label><input id="c" role="combobox">`;
    const close = () => document.querySelector("body > [role=listbox]")?.remove();
    input("c").addEventListener("input", () => {
      close();
      if (input("c").value) document.body.insertAdjacentHTML("beforeend", `<div role="listbox"><div class="no-results">No results</div></div>`);
    });
    input("c").addEventListener("keydown", (e) => e.key === "Escape" && close());
    document.addEventListener("mousedown", (e) => e.target !== input("c") && close(), { signal: page.signal });
    const r = await apply({ City: "Narnia" });
    expect([r.why("City"), document.querySelectorAll("[role=listbox]").length]).toEqual(["no option matches", 0]);
  });

  it("what changes while the last list is waited for is listed", async () => {
    document.body.innerHTML = `<label for="r">Region</label><input id="r" value="Normandy">`;
    mountFake({ label: "Country", named: "before", options: ["Spain"], onPick: () => later(() => (input("r").value = ""), 3000) });
    mountFake({ label: "Late", named: "before", delayMs: 60_000 });
    const r = await apply({ Country: "Spain", Late: "X" }, { run: start({ listMs: 100, settleMs: 1500 }) });
    expect(r.changed).toEqual([{ fieldId: "Region", by: "Country", before: "Normandy", after: "" }]);
  });

  it("a multi-select's choices share one time", async () => {
    const f = mountFake({ label: "Skills", delayMs: 60_000, named: "before" });
    const t0 = Date.now();
    const r = await apply({ Skills: ["A", "B", "C", "D", "E", "F"] }, { run: start({ listMs: 5000, chooseMs: 2500 }), more: { all: true } });
    expect([f.picks, r.filled]).toEqual([[], []]);
    expect(Date.now() - t0).toBeLessThan(6500);
  }, 60_000);

  it("a search stops once its list can't be told to be its own", async () => {
    const run = start();
    run.unnamedTimedOut = true;
    const f = mountFake({ search: "only", options: ["London"] });
    const typed: string[] = [];
    f.el.addEventListener("input", () => (f.el as HTMLInputElement).value && typed.push((f.el as HTMLInputElement).value));
    expect(await reason(choose(run, f.el, ["London", "London Town", "Greater London"]))).toBe("can't tell which list is its own");
    expect(typed).toEqual(["Londo"]);
  });

  it("after a doubt, a list named by its widget is still chosen from", async () => {
    const run = start();
    const a = mountFake({ search: "only", options: ["London"], label: "A" });
    expect(await reason(choose(run, a.el, ["London"]))).toBe("chose London");
    // Opening it showed nothing, so what opening asked for may still come: only named lists are trusted now.
    const b = mountFake({ label: "B", named: "before" });
    expect(await reason(choose(run, b.el, ["Yes"]))).toBe("chose Yes");
  });
});

describe("P5: what the candidate changes stays, and is said", () => {
  it("answers given while the page was read, or the model asked", async () => {
    document.body.innerHTML = `${group("radio")}<label for="s">State</label><select id="s"><option value="">-</option><option>Ohio</option><option>Utah</option></select><label for="r">Region</label><input id="r"><label><input type="checkbox" id="c" name="c" value="c"> Agree</label>`;
    const r = await apply({ Auth: "Yes", State: "Ohio", Region: "x", Agree: "false" }, {
      run: watched(),
      between: () => {
        act(input("i-No"));
        input("i-No").checked = true;
        act(document.getElementById("s")!);
        document.querySelector("select")!.value = "Utah";
        act(input("r"), "keydown");
        input("r").value = "mine";
        act(input("c"));
        input("c").checked = true;
      },
    });
    expect([ticked(), document.querySelector("select")!.value, input("r").value]).toEqual([["No", "c"], "Utah", "mine"]);
    expect(r.filled).toEqual([]);
    expect(["Auth", "State", "Region", "Agree"].map(r.why)).toEqual([TOUCHED, TOUCHED, TOUCHED, TOUCHED]);
  });

  it("through a control drawn in front of the input", async () => {
    document.body.innerHTML = `${group("radio")}<div role="button" id="front">No</div>`;
    const r = await apply({ Auth: "Yes" }, { run: watched(), between: () => (act(document.getElementById("front")!), (input("i-No").checked = true)) });
    expect([ticked(), r.why("Auth")]).toEqual([["No"], TOUCHED]);
  });

  it("a touch that changes nothing doesn't block a plain field", async () => {
    document.body.innerHTML = `${group("radio")}<label for="r">Region</label><input id="r">`;
    const r = await apply({ Auth: "Yes", Region: "Nord" }, { run: watched(), between: () => (act(input("i-Yes")), act(input("r"))) });
    expect([ticked(), input("r").value, r.filled]).toEqual([["Yes"], "Nord", ["Auth", "Region"]]);
  });

  it("a touch doesn't hide a later loss (I2)", async () => {
    document.body.innerHTML = `<label for="r">Region</label><input id="r"><label for="s">State</label><select id="s"><option value="">-</option><option>Ohio</option></select>`;
    mountFake({ label: "Country", named: "before", options: ["Spain"], onPick: () => ((input("r").value = ""), (document.querySelector("select")!.value = "")) });
    const run = watched();
    act(input("r"));
    act(document.querySelector("select")!);
    const r = await apply({ Region: "Nord", State: "Ohio", Country: "Spain" }, { run });
    expect(r.filled).toEqual(["Country"]);
    // Touched before it was filled, not since: the page did this.
    expect(r.changed).toEqual([["Region", "Nord"], ["State", "Ohio"]].map(([fieldId, before]) => ({ fieldId, by: "Country", before, after: "" })));
  });

  it("a filled radio and a filled dropdown they change afterwards (M2)", async () => {
    document.body.innerHTML = group("radio");
    const one = mountFake({ label: "One", named: "before" });
    mountFake({
      label: "Two", named: "before", onPick: () => {
        act(input("i-No"));
        input("i-No").checked = true;
        act(one.el);
        one.value = "No";
        (one.el as HTMLInputElement).value = "No";
      },
    });
    const r = await apply({ Auth: "Yes", One: "Yes", Two: "Yes" }, { run: watched() });
    expect([ticked(), one.value]).toEqual([["No"], "No"]);
    expect(r.filled).toEqual(["Two"]);
    expect([r.why("Auth"), r.why("One")]).toEqual([TOUCHED, TOUCHED]);
  });

  it("a hidden select isn't put back over their choice (I5)", async () => {
    document.body.innerHTML = `<label for="s" id="l">Country</label><select id="s" class="select2-hidden-accessible"><option value="">Pick</option><option value="1">France</option><option value="2">Italy</option><option value="3">Spain</option></select>
      <span class="select2 select2-container"><span class="select2-selection" role="combobox" aria-labelledby="l"><span class="select2-selection__rendered">Pick</span></span></span>
      <span class="select2-container"><span class="select2-dropdown"><input class="select2-search__field" type="search"></span></span>`;
    const select = document.querySelector("select")!;
    const rendered = document.querySelector(".select2-selection__rendered")!;
    select.addEventListener("change", () => (rendered.textContent = select.selectedOptions[0]?.textContent ?? "Pick"));
    const run = watched();
    later(() => {
      act(document.querySelector(".select2-search__field")!, "keydown");
      select.value = "3";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    }, 100);
    expect(await reason(choose(run, document.querySelector<HTMLElement>(".select2-selection")!, ["Italy"]))).toBe(TOUCHED);
    expect([select.value, rendered.textContent]).toEqual(["3", "Spain"]);
  });

  it("a slow cascade is named after the field that caused it (M5)", async () => {
    const state = mountFake({ label: "State", named: "before", options: ["Ohio"] });
    mountFake({ label: "Country", named: "before", options: ["USA"], onPick: () => later(() => ((state.el as HTMLInputElement).value = ""), 700) });
    mountFake({ label: "Gender", named: "before", delayMs: 380 });
    const r = await apply({ State: "Ohio", Country: "USA", Gender: "Yes" });
    expect(r.changed).toEqual([{ fieldId: "State", by: "Country", before: "Ohio", after: "" }]);
  });
});

describe("P6: a typeahead takes its own results only", () => {
  const PLACE = "London, England, United Kingdom";
  const box = (id: string) => document.getElementById(id)!;
  function row(into: HTMLElement, to: HTMLInputElement) {
    const d = Object.assign(document.createElement("div"), { textContent: PLACE });
    d.addEventListener("mousedown", () => ((to.value = PLACE), into.replaceChildren()));
    into.replaceChildren(d);
  }
  const page = () => (document.body.innerHTML = `<div><label for="a">Current location</label><input id="a" type="text"><div class="dropdown-results" id="ra"></div><label for="b">Preferred location</label><input id="b" type="text"><div class="dropdown-results" id="rb"></div></div>`);

  it("not another box's, on show before", async () => {
    page();
    row(box("ra"), input("a"));
    expect((await choose(start(), input("b"), ["London, United Kingdom"])).ok).toBe(false);
    expect([input("a").value, input("b").value]).toEqual(["", ""]);
  });

  it("not another box's, that come meanwhile", async () => {
    page();
    later(() => row(box("ra"), input("a")), 100);
    expect((await choose(start(), input("b"), ["London, United Kingdom"])).ok).toBe(false);
    expect([input("a").value, input("b").value]).toEqual(["", ""]);
  });

  it("not results that were there before it typed", async () => {
    document.body.innerHTML = `<div><label for="b">Location</label><input id="b" type="text"><div class="dropdown-results" id="rb"></div></div>`;
    row(box("rb"), input("b"));
    expect((await choose(start(), input("b"), ["London, United Kingdom"])).ok).toBe(false);
    expect(input("b").value).toBe("");
  });

  it("its own, also in a shared parent", async () => {
    page();
    input("b").addEventListener("input", () => later(() => input("b").value && row(box("rb"), input("b")), 30));
    expect(await reason(choose(start(), input("b"), ["London, United Kingdom"]))).toBe(`chose ${PLACE}`);
    expect([input("a").value, input("b").value]).toEqual(["", PLACE]);
  });
});

describe("Fix round 2: what exempts a widget from the doubt is what was seen", () => {
  /** A listbox button whose list comes `listMs` after the click, at body level; `host`: it names an empty element that stays. */
  function button(id: string, label: string, o: { host?: boolean; listMs: number }) {
    const box = document.createElement("div");
    box.innerHTML = `<label for="${id}">${label}</label><button type="button" id="${id}" aria-haspopup="listbox"${o.host ? ` aria-controls="${id}-host"` : ""}>Select One</button>${o.host ? `<div id="${id}-host"></div>` : ""}`;
    document.body.append(box);
    const el = box.querySelector("button")!;
    const clicked: string[] = [];
    let list: HTMLElement | null = null;
    const close = () => (list?.remove(), (list = null));
    el.addEventListener("click", () => {
      if (list) return close();
      later(() => {
        close();
        list = Object.assign(document.createElement("ul"), { role: "listbox" });
        list.setAttribute("role", "listbox");
        for (const t of ["Yes", "No"]) {
          const li = Object.assign(document.createElement("li"), { textContent: t });
          li.setAttribute("role", "option");
          li.addEventListener("click", () => (clicked.push(t), (el.textContent = t), close()));
          list.append(li);
        }
        document.body.append(list);
      }, o.listMs);
    });
    el.addEventListener("keydown", (e) => e.key === "Escape" && close());
    return { el, clicked };
  }

  it.each([[true, "names an empty element that exists"], [false, "names nothing (control)"]])("I1: B's late list never answers C, when B %s", async (host) => {
    const run = start();
    const b = button("b", "B", { host: host as boolean, listMs: 880 });
    const c = button("c", "C", { listMs: 60_000 });
    expect(await reason(choose(run, b.el, ["No"]))).toBe("its list didn't open");
    expect(await reason(choose(run, c.el, ["Yes"]))).toBe("can't tell which list is its own");
    expect([b.clicked, c.clicked, b.el.textContent, c.el.textContent]).toEqual([[], [], "Select One", "Select One"]);
  }, 20_000);

  it("I1: the same order through a Fill: nothing on the page, nothing listed as a cascade", async () => {
    const b = button("b", "B", { host: true, listMs: 880 });
    const c = button("c", "C", { listMs: 60_000 });
    const r = await apply({ B: "No", C: "Yes" });
    expect([b.clicked, c.clicked, b.el.textContent, c.el.textContent]).toEqual([[], [], "Select One", "Select One"]);
    expect([r.filled, r.why("B"), r.why("C"), r.changed]).toEqual([[], "its list didn't open", "can't tell which list is its own", []]);
  }, 20_000);

  it("I1: a widget whose list was seen in the element it names leaves no doubt", async () => {
    const run = start();
    const a = lateSearch({ id: "own", opens: ["Aalto", "Bocconi"], resultsMs: 5000, results: ["Yes", "No"] });
    expect((await choose(run, a.el, ["Essex Business"])).ok).toBe(false);
    const b = mountFake({ label: "B" });
    expect(await reason(choose(run, b.el, ["Yes"]))).toBe("chose Yes");
    expect([a.clicked, b.picks]).toEqual([[], ["Yes"]]);
  }, 20_000);

  it("m14: a search that opened a list, then said 'No results' in its own box, may still answer late", async () => {
    const run = start();
    const box = document.createElement("div");
    box.innerHTML = `<label for="a">School</label><div class="home"><input id="a" role="combobox"></div>`;
    document.body.append(box);
    const a = input("a");
    const got: string[] = [];
    const list = (texts: string[], cls: string) => {
      document.querySelectorAll(".late").forEach((x) => x.remove());
      const ul = Object.assign(document.createElement("ul"), { className: cls });
      ul.setAttribute("role", "listbox");
      for (const t of texts) {
        const li = Object.assign(document.createElement("li"), { textContent: t });
        li.setAttribute("role", "option");
        li.addEventListener("click", () => (got.push(t), (a.value = t), ul.remove()));
        ul.append(li);
      }
      document.body.append(ul);
    };
    a.addEventListener("click", () => later(() => list(["Harvard", "MIT"], "late virtual"), 0));
    a.addEventListener("input", () => {
      if (!a.value) return;
      document.querySelectorAll(".late").forEach((x) => x.remove());
      box.querySelector(".home")!.append(Object.assign(document.createElement("div"), { className: "late no-results", textContent: "No results" }));
      later(() => list(["Yes", "No"], "late"), 1800);
    });
    a.addEventListener("keydown", (e) => e.key === "Escape" && document.querySelectorAll("ul.late").forEach((x) => x.remove()));
    const b = button("b", "B", { listMs: 60_000 });
    expect((await choose(run, a, ["Bocconi"])).ok).toBe(false);
    run.t.listMs = 3000;
    expect(await reason(choose(run, b.el, ["Yes"]))).toBe("can't tell which list is its own");
    expect([got, a.value, b.clicked, b.el.textContent]).toEqual([[], "", [], "Select One"]);
  }, 20_000);

  it("m6: a search prompt, while a note of something else appears on the page during its search", async () => {
    document.body.innerHTML = `<div><label for="p">Country</label><div data-uxi-widget-type="multiselect" data-automation-id="multiSelectContainer"><input id="p" data-uxi-widget-type="selectinput"></div></div>`;
    const clicked: string[] = [];
    input("p").addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      later(() => document.body.append(Object.assign(document.createElement("div"), { className: "jobs-no-results", textContent: "No other jobs" })), 50);
      later(() => {
        const list = Object.assign(document.createElement("div"), { role: "listbox" });
        list.setAttribute("role", "listbox");
        list.innerHTML = `<div role="option">Yes</div><div role="option">No</div>`;
        list.addEventListener("click", (ev) => clicked.push((ev.target as Element).textContent!));
        document.body.append(list);
      }, 2500);
    });
    const run = start();
    expect((await choose(run, input("p"), ["Portugal"])).ok).toBe(false);
    run.t.listMs = 3000;
    const b = mountFake({ label: "B", delayMs: 60_000 });
    expect(await reason(choose(run, b.el, ["Yes"]))).toBe("can't tell which list is its own");
    expect([clicked, b.picks]).toEqual([[], []]);
  }, 30_000);

  it("m6: a note of something else that appears during a search isn't its answer", async () => {
    const run = start();
    const a = lateSearch({ resultsMs: 60_000, results: ["Yes", "No"] });
    a.el.addEventListener("input", () => later(() => document.body.append(Object.assign(document.createElement("div"), { className: "jobs-no-results", textContent: "No other jobs" })), 30), { once: true });
    expect(await reason(choose(run, a.el, ["Bocconi"]))).toBe("its list didn't open");
    expect([a.clicked, a.el.value]).toEqual([[], ""]);
  }, 20_000);
});

describe("Fix round 2: a typeahead's results that come after it gave up", () => {
  /** A location box whose plain result rows come `ms` after the typing, whatever happened since; they close on a click outside. */
  function place(ms: number) {
    const box = document.createElement("div");
    box.innerHTML = `<label for="loc">Location</label><div><input id="loc" type="text"><div class="dropdown-results" id="res"></div></div>`;
    document.body.append(box);
    const res = box.querySelector<HTMLElement>("#res")!;
    input("loc").addEventListener("input", () => input("loc").value && later(() => (res.innerHTML = `<div>Paris, France</div><div>Paris, Texas, United States</div>`), ms));
    document.addEventListener("mousedown", (e) => !box.contains(e.target as Node) && res.replaceChildren(), { signal: page.signal });
    return res;
  }

  it("are closed at the end of the Fill", async () => {
    const res = place(480);
    const r = await apply({ Location: "Lyon, France" });
    expect([r.why("Location"), res.children.length, input("loc").value]).toEqual(["no option matches", 0, ""]);
  });

  it("rows it showed before its typing aren't its results, and are left as they are", async () => {
    const res = place(60_000);
    res.innerHTML = `<div>Use my location</div>`;
    let clicks = 0;
    document.addEventListener("mousedown", () => clicks++, { signal: page.signal });
    const r = await apply({ Location: "Lyon, France" });
    expect([r.why("Location"), res.textContent, clicks]).toEqual(["no option matches", "Use my location", 0]);
  });

  it("are waited for, within the time a late list gets, and closed", async () => {
    const res = place(1200);
    const t0 = Date.now();
    const r = await apply({ Location: "Lyon, France" }, { run: start({ settleMs: 3000 }) });
    const took = Date.now() - t0;
    await new Promise((done) => setTimeout(done, 1000));
    expect([r.why("Location"), res.children.length]).toEqual(["no option matches", 0]);
    // Once they came, not the whole time a late list may take: about 1.2 s, then a step of closing.
    expect(took).toBeLessThan(3000);
  });

  it("aren't closed by a click outside while the candidate has a list open", async () => {
    const res = place(600);
    const run = watched();
    expect(await reason(choose(run, input("loc"), ["Lyon, France"]))).toBe("no option matches");
    document.body.insertAdjacentHTML("beforeend", `<button type="button" id="theirs">Pick</button>`);
    act(document.getElementById("theirs")!);
    document.body.insertAdjacentHTML("beforeend", `<div role="listbox" id="their-list"><div role="option">Mine</div></div>`);
    await new Promise((done) => setTimeout(done, 400));
    let clicks = 0;
    document.addEventListener("mousedown", () => clicks++, { signal: page.signal });
    await settle(run);
    expect([res.children.length > 0, document.querySelectorAll("#their-list").length, clicks]).toEqual([true, 1, 0]);
  });

  it("are closed by the end of the Fill when they come while the next field is chosen", async () => {
    const res = place(700);
    mountFake({ label: "B", named: "before", delayMs: 100 });
    const r = await apply({ Location: "Lyon, France", B: "Yes" });
    expect([r.filled, res.children.length]).toEqual([["B"], 0]);
  });
});

describe("Fix round 2: the end of a Fill while the candidate has a list open", () => {
  // Round 4 (M1): no Escape while their list is open, since it could close theirs; ours is left open.
  it("our late list, named by its widget, is left open; theirs stays", async () => {
    const run = watched();
    const a = mountFake({ label: "A", named: "before", delayMs: 60_000 });
    expect(await reason(choose(run, a.el, ["Yes"]))).toBe("its list didn't open");
    a.openNow(); // its list, late
    document.body.insertAdjacentHTML("beforeend", `<button type="button" id="theirs">Pick</button>`);
    act(document.getElementById("theirs")!);
    document.body.insertAdjacentHTML("beforeend", `<div role="listbox" id="their-list"><div role="option">Mine</div></div>`);
    await settle(run);
    expect([a.lists.length, document.querySelectorAll("#their-list").length, a.picks]).toEqual([1, 1, []]);
  });
});

describe("Fix round 2: a change made while the page was read is reported", () => {
  /** A box whose page puts its stored text back on any mousedown outside it (as SuccessFactors does with typed text). */
  function program() {
    document.body.insertAdjacentHTML("beforeend", `<label for="p">Program</label><input id="p" value="AMD">`);
    input("p").value = "EU"; // typed by the candidate before the Fill
    document.addEventListener("mousedown", (e) => e.target !== input("p") && (input("p").value = "AMD"), { signal: page.signal });
  }

  /** Read the page, read the dropdown's options as the probes do, then fill only the dropdown. */
  async function fillAfterReading(run: ChoiceRun) {
    const fields = extractFields(document);
    const id = (label: string) => fields.find((f) => f.label === label)!.id;
    await readOptions(run, document.getElementById(fakes[0].el.id)!);
    const assignments: Assignment[] = [{ fieldId: id("Country"), value: "Spain", source: "llm", origin: "cv", confidence: "high" }];
    const result = await applyAssignments(document, fields, assignments, null, undefined, run);
    const item = buildReview(fields, assignments, result).find((i) => i.fieldId === id("Program"));
    return { result, id, item };
  }

  it("the page puts text back when a list is opened for reading: listed, though nobody asked about the field", async () => {
    program();
    mountFake({ label: "Country", options: ["Spain", "Italy"] });
    const { result, id, item } = await fillAfterReading(start());
    expect(input("p").value).toBe("AMD");
    expect(result.changed).toEqual([{ fieldId: id("Program"), by: "", before: "EU", after: "AMD" }]);
    expect([item?.status, item?.value, item?.reason]).toEqual(["check", "AMD", `Changed from "EU" to "AMD" while the page was read, before anything was filled`]);
  });

  it("also when the candidate made it", async () => {
    document.body.insertAdjacentHTML("beforeend", `<label for="p">Program</label><input id="p" value="AMD">`);
    mountFake({ label: "Country", options: ["Spain", "Italy"] });
    const run = watched();
    const fields = extractFields(document);
    act(input("p"), "keydown");
    input("p").value = "EU";
    const assignments: Assignment[] = [{ fieldId: fields.find((f) => f.label === "Country")!.id, value: "Spain", source: "llm", origin: "cv", confidence: "high" }];
    const result = await applyAssignments(document, fields, assignments, null, undefined, run);
    expect([input("p").value, result.changed]).toEqual(["EU", [{ fieldId: fields.find((f) => f.label === "Program")!.id, by: "", before: "AMD", after: "EU" }]]);
  });
});

describe("Fix round 2: what stands for a field, and who changed it", () => {
  it.each([
    ["an input of type hidden", `<input type="hidden" name="city" value="">`],
    ["an input hidden by its style", `<input type="text" name="city" style="display:none">`],
  ])("N2: the box gone, %s with its name doesn't stand for it", async (_n, twin) => {
    document.body.innerHTML = `<label>City <input name="city" type="text"></label>${twin}<label>Other <input name="other" type="text"></label>`;
    const box = document.querySelector<HTMLInputElement>('label input[name="city"]')!;
    const mirror = document.querySelector<HTMLInputElement>('input[name="city"]:not(label input)')!;
    box.addEventListener("input", () => (mirror.value = box.value));
    document.querySelector<HTMLInputElement>('input[name="other"]')!.addEventListener("input", () => box.closest("label")!.remove());
    const fields = extractFields(document);
    const id = (l: string) => fields.find((f) => f.label.startsWith(l))!.id;
    const answers = [["City", "Paris"], ["Other", "x"]].map(([l, value]) => ({ fieldId: id(l), value, source: "llm" as const, origin: "cv" as const, confidence: "high" as const }));
    const r = await applyAssignments(document, fields, answers, null, undefined, start());
    expect([r.filled, r.skipped, r.shown[id("City")]]).toEqual([[id("Other")], [{ fieldId: id("City"), reason: REPLACED }], undefined]);
    expect(mirror.getAttributeNames().filter((a) => a.startsWith("data-af-"))).toEqual([]);
  });

  it("N2: the box drawn again as another type of input doesn't stand for it", async () => {
    document.body.innerHTML = `<div id="w"><label for="c">City</label><input id="c" type="text"></div><label for="o">Other</label><input id="o" type="text">`;
    input("o").addEventListener("input", () => (document.getElementById("w")!.innerHTML = `<label for="c">City</label><input id="c" type="checkbox" value="Paris">`));
    const r = await apply({ City: "Paris", Other: "x" });
    expect([r.filled, r.why("City")]).toEqual([["Other"], REPLACED]);
  });

  it("N1: a change the page made, while the candidate only touched the page background, is the page's", async () => {
    document.body.innerHTML = `<p id="bg">Some text</p><label for="c">City</label><input id="c" type="text">`;
    const r = await apply({ City: "Paris" }, { run: watched(), between: () => ((input("c").value = "Lyon"), act(document.getElementById("bg")!), act(document.getElementById("bg")!, "keydown")) });
    expect([input("c").value, r.filled, r.why("City")]).toEqual(["Lyon", [], "the page changed this field meanwhile"]);
    expect(r.item("City")?.status).toBe("needs");
  });

  it("N1: the same change with a touch in the field itself is the candidate's", async () => {
    document.body.innerHTML = `<label for="c">City</label><input id="c" type="text">`;
    const r = await apply({ City: "Paris" }, { run: watched(), between: () => (act(input("c"), "keydown"), (input("c").value = "Lyon")) });
    expect([input("c").value, r.filled, r.why("City")]).toEqual(["Lyon", [], TOUCHED]);
  });
});

describe("M1: 'licence' isn't a degree by itself", () => {
  const of = (...labels: string[]) => labels.map((l) => ({ value: l, label: l }));
  const pick = (labels: string[], value: string, o = {}) => {
    const m = matchChoice(of(...labels), value, o);
    return typeof m === "string" ? m : m.option.label;
  };
  it.each([
    [["Licence", "Certificate", "None"], "Bachelor's degree", {}, "none"],
    [["Licence", "Master", "None"], "Bachelor's degree", { safeOnly: true }, "none"],
    [["Driving licence", "Bachelor"], "Licence", { safeOnly: true }, "none"],
    [["Licence", "Master", "Doctorate"], "Bachelor's degree", {}, "Licence"],
    [["Licence / Bachelor", "Master"], "Bachelor", { safeOnly: true }, "Licence / Bachelor"],
    [["Licence", "Master"], "Licence", { safeOnly: true }, "Licence"],
    [["Licence / Master", "Doctorate"], "Master", { safeOnly: true }, "none"],
  ])("%j for %s %j: %s", (labels, value, o, want) => expect(pick(labels, value, o)).toBe(want));
});


describe("Fix round 3: a list that appears while the focus is on another control is nobody's", () => {
  const CANT_TELL = "can't tell which list is its own";
  const labels = (r: { options: Array<{ label: string }> }) => r.options.map((o) => o.label);
  type Kind = "combobox" | "text" | "button";
  let n = 0;
  /**
   * A control that opens its own list, in the body and named by nothing, `ms` after it gets the
   * focus (a combobox: or a click), as focus.html's first question does. `focusable: false`: a
   * combobox that can't take the focus, so only a click opens it. `comes`: a list on its way still
   * comes after a click elsewhere (which only closes one on show). `named`: the list's id, which the
   * control names.
   */
  function opensOnFocus(kind: Kind, label: string, o: { ms?: number; options?: string[]; focusable?: boolean; comes?: boolean; named?: string } = {}) {
    const { ms = 100, options = ["Yes", "No"], focusable = true, comes = false, named } = o;
    const { signal } = page;
    const id = `focus-${kind}-${++n}`;
    const box = document.createElement("div");
    box.innerHTML =
      kind === "combobox"
        ? `<span id="${id}-l">${label}</span><div id="${id}" role="combobox"${focusable ? ` tabindex="0"` : ""} aria-haspopup="listbox" aria-labelledby="${id}-l">Select One</div>`
        : kind === "text"
          ? `<label for="${id}">${label}</label><input type="text" id="${id}">`
          : `<button type="button" id="${id}">${label}</button>`;
    document.body.append(box);
    const el = box.querySelector<HTMLElement>(`#${id}`)!;
    if (named) el.setAttribute("aria-controls", named);
    const clicked: string[] = [];
    let list: HTMLElement | null = null;
    let opening: ReturnType<typeof setTimeout> | null = null;
    const close = (stop = true) => {
      if (opening && stop) clearTimeout(opening);
      if (stop) opening = null;
      list?.remove();
      list = null;
    };
    const open = () => {
      if (list || opening) return;
      opening = setTimeout(() => {
        opening = null;
        if (signal.aborted) return;
        list = document.createElement("ul");
        list.setAttribute("role", "listbox");
        if (named) list.id = named;
        for (const t of options) {
          const li = Object.assign(document.createElement("li"), { textContent: t });
          li.setAttribute("role", "option");
          li.addEventListener("click", () => {
            clicked.push(t);
            if (kind === "text") (el as HTMLInputElement).value = t;
            else if (kind === "combobox") el.textContent = t;
            close();
          });
          list.append(li);
        }
        document.body.append(list);
      }, ms);
    };
    el.addEventListener("focus", open);
    if (kind === "combobox") el.addEventListener("click", () => (list ? close() : open()));
    el.addEventListener("keydown", (e) => e.key === "Escape" && close());
    document.addEventListener("mousedown", (e) => !box.contains(e.target as Node) && !list?.contains(e.target as Node) && close(!comes), { signal });
    const shown = () => (kind === "text" ? (el as HTMLInputElement).value : kind === "combobox" ? el.textContent : "");
    return { el, clicked, shown, open: () => list !== null };
  }

  /** `by` moves the focus onto `to`: a page script, or the candidate pressing Tab in the widget at work. */
  const move = (by: "script" | "candidate", to: HTMLElement) => {
    if (by === "candidate") act(document.activeElement ?? document.body, "keydown");
    to.focus();
  };

  // Round 4 (ruling A): B is opened again once X's time is over, and its own slow list no longer fits its time.
  it("focus.html's order through a Fill: B never takes the list the first question opens on a script's focus, and is left blank", async () => {
    const x = opensOnFocus("combobox", "Have you used our app?");
    const b = mountFake({ label: "Would you recommend it?", button: true, delayMs: 1500, options: ["No", "Yes"] });
    b.el.addEventListener("click", () => later(() => x.el.focus(), 300), { once: true });
    const r = await apply({ "Have you used our app?": "No", "Would you recommend it?": "Yes" }, { run: start({ listMs: 3000 }) });
    expect([x.clicked, x.shown(), b.picks]).toEqual([["No"], "No", []]);
    expect([r.filled, r.why("Would you recommend it?")]).toEqual([["Have you used our app?"], "its list didn't open"]);
  }, 20_000);

  const MOVES = (["script", "candidate"] as const).flatMap((by) => (["text", "button", "combobox"] as const).map((kind) => [by, kind] as const));

  // Round 4 (ruling A): a combobox this run read takes the focus back from a script: B is opened again after its time and reads its own list.
  it.each(MOVES)("reading: a focus move by the %s onto a %s that opens its own list: never read as B's", async (by, kind) => {
    const run = watched({ listMs: 2000 });
    const t = opensOnFocus(kind, "Elsewhere");
    // A combobox this run opened before: one that takes the focus back must not be trusted either.
    if (kind === "combobox") expect((await readOptions(run, t.el)).options.length).toBe(2);
    const b = mountFake({ label: "B", button: true, delayMs: 1500, options: ["Red", "Blue"] });
    b.el.addEventListener("click", () => later(() => move(by, t.el), 300), { once: true });
    const got = await readOptions(run, b.el);
    expect(labels(got)).toEqual(by === "script" && kind === "combobox" ? ["Red", "Blue"] : []);
    expect(t.clicked).toEqual([]);
  }, 20_000);

  // Round 4 (ruling A): a combobox this run chose in takes the focus back from a script: B is opened again after its time and chooses in its own list.
  it.each(MOVES)("choosing: a focus move by the %s onto a %s that opens its own list: never chosen in for B", async (by, kind) => {
    const run = watched({ listMs: 2000 });
    const t = opensOnFocus(kind, "Elsewhere");
    if (kind === "combobox") expect(await reason(choose(run, t.el, ["No"]))).toBe("chose No");
    const was = t.shown();
    const b = mountFake({ label: "B", button: true, delayMs: 1500, options: ["No", "Yes"] });
    b.el.addEventListener("click", () => later(() => move(by, t.el), 300), { once: true });
    const again = by === "script" && kind === "combobox";
    expect((await choose(run, b.el, ["Yes"])).ok).toBe(again);
    expect([t.clicked.slice(kind === "combobox" ? 1 : 0), t.shown(), b.picks]).toEqual([[], was, again ? ["Yes"] : []]);
  }, 20_000);

  it("the list comes once the read that saw the focus move is over: no later widget's either", async () => {
    const run = start({ listMs: 2000 });
    const t = opensOnFocus("text", "Elsewhere", { ms: 500, comes: true });
    const a = mountFake({ label: "A", named: "before", delayMs: 20 });
    a.el.addEventListener("click", () => later(() => t.el.focus(), 10), { once: true });
    expect(labels(await readOptions(run, a.el))).toEqual(["Yes", "No"]);
    const c = mountFake({ label: "C", delayMs: 60_000 });
    expect(await choose(run, c.el, ["Yes"])).toEqual({ ok: false, reason: CANT_TELL });
    expect([t.clicked, t.shown(), c.picks]).toEqual([[], "", []]);
  }, 20_000);

  it("a script moves the focus between two fields: the next one doesn't take what it opens", async () => {
    const run = start({ listMs: 2000 });
    const t = opensOnFocus("text", "Elsewhere", { ms: 300, comes: true });
    const a = mountFake({ label: "A", named: "before" });
    expect(await reason(choose(run, a.el, ["Yes"]))).toBe("chose Yes");
    t.el.focus(); // a page script, while no widget is at work
    const b = mountFake({ label: "B", delayMs: 60_000 });
    expect(await choose(run, b.el, ["Yes"])).toEqual({ ok: false, reason: CANT_TELL });
    expect([t.clicked, t.shown(), b.picks]).toEqual([[], "", []]);
  }, 20_000);

  it("the focus is on another control already, and the widget can't take it: a list that appears is not its own", async () => {
    const t = opensOnFocus("text", "Elsewhere", { ms: 300, comes: true });
    t.el.focus(); // before the Fill
    const run = start({ listMs: 2000 });
    const b = opensOnFocus("combobox", "B", { ms: 60_000, focusable: false });
    expect(await choose(run, b.el, ["Yes"])).toEqual({ ok: false, reason: CANT_TELL });
    expect([t.clicked, t.shown(), b.clicked]).toEqual([[], "", []]);
  }, 20_000);

  it("the focus stays on another control while a named list is read: a list that appears after is still nobody's", async () => {
    document.body.insertAdjacentHTML("beforeend", `<label for="plain">Plain</label><input id="plain" type="text">`);
    input("plain").focus(); // before the Fill: it opens nothing, as far as anyone can tell
    const run = start();
    const b = opensOnFocus("combobox", "B", { focusable: false, named: "b-list" });
    expect(labels(await readOptions(run, b.el))).toEqual(["Yes", "No"]);
    const c = mountFake({ label: "C", delayMs: 60 });
    expect(await choose(run, c.el, ["Yes"])).toEqual({ ok: false, reason: CANT_TELL });
    expect(c.picks).toEqual([]);
  }, 20_000);

  // What still counts as the widget's own.

  it("the Fill's own typing in a text box leaves the next dropdown's list its own", async () => {
    document.body.innerHTML = `<label for="name">Name</label><input id="name" type="text">`;
    const b = mountFake({ label: "B", delayMs: 60 });
    const r = await apply({ Name: "Ann", B: "Yes" });
    expect([r.filled, b.picks, input("name").value]).toEqual([["Name", "B"], ["Yes"], "Ann"]);
  });

  it("a list that takes the focus when it opens is still its widget's", async () => {
    const run = start();
    const b = mountFake({ label: "B", delayMs: 60 });
    b.el.addEventListener("click", () => later(() => {
      const row = b.lists[0]?.querySelector<HTMLElement>('[role="option"]');
      row?.setAttribute("tabindex", "-1");
      row?.focus();
    }, 70), { once: true });
    expect(await reason(choose(run, b.el, ["Yes"]))).toBe("chose Yes");
    expect(b.picks).toEqual(["Yes"]);
  });

  it("so is a list without a listbox role whose row takes the focus", async () => {
    const run = start();
    const b = mountFake({ label: "B", delayMs: 60, bare: true });
    b.el.addEventListener("click", () => later(() => {
      const row = b.lists[0]?.querySelector<HTMLElement>('[role="option"]');
      row?.setAttribute("tabindex", "-1");
      row?.focus();
    }, 70), { once: true });
    expect(await reason(choose(run, b.el, ["Yes"]))).toBe("chose Yes");
  });

  it("so is a list box that takes the focus while it is still empty", async () => {
    const run = start();
    const b = mountFake({ label: "B", delayMs: 60, options: [] });
    const rows = ["Yes", "No"];
    b.el.addEventListener("click", () => later(() => {
      const list = b.lists[0];
      list.setAttribute("tabindex", "0");
      list.focus();
      later(() => list.append(...rows.map((t) => {
        const row = Object.assign(document.createElement("div"), { textContent: t });
        row.setAttribute("role", "option");
        row.addEventListener("click", () => (b.picks.push(t), (b.el as HTMLInputElement).value = t, list.remove()));
        return row;
      })), 30);
    }, 70), { once: true });
    expect(await reason(choose(run, b.el, ["Yes"]))).toBe("chose Yes");
  });

  it("the focus going to something that is no control (a popup's frame) leaves the list its own", async () => {
    const run = start();
    const b = mountFake({ label: "B", delayMs: 100 });
    b.el.addEventListener("click", () => later(() => {
      const frame = Object.assign(document.createElement("div"), { tabIndex: -1 });
      document.body.append(frame);
      frame.focus();
    }, 20), { once: true });
    expect(await reason(choose(run, b.el, ["Yes"]))).toBe("chose Yes");
  });

  it("the page moves the focus to the next field: that field still takes its own list", async () => {
    const run = start();
    const c = mountFake({ label: "C", delayMs: 60 });
    const a = mountFake({ label: "A", named: "before", onPick: () => later(() => c.el.focus(), 10) });
    expect(await reason(choose(run, a.el, ["Yes"]))).toBe("chose Yes");
    expect(await reason(choose(run, c.el, ["No"]))).toBe("chose No");
    expect([a.picks, c.picks]).toEqual([["Yes"], ["No"]]);
  });

  it("the widget the focus stayed on may still take its own list", async () => {
    const x = mountFake({ label: "X", delayMs: 60 });
    x.el.focus(); // before the Fill
    const run = start();
    const b = opensOnFocus("combobox", "B", { focusable: false, named: "b2-list" });
    expect(labels(await readOptions(run, b.el))).toEqual(["Yes", "No"]);
    expect(await reason(choose(run, x.el, ["Yes"]))).toBe("chose Yes");
    expect(x.picks).toEqual(["Yes"]);
  }, 20_000);

  it("after a focus move, a list its widget names is still read", async () => {
    const run = start({ listMs: 2000 });
    const t = opensOnFocus("text", "Elsewhere");
    const b = mountFake({ label: "B", named: "before", delayMs: 500, options: ["Red", "Blue"] });
    b.el.addEventListener("click", () => later(() => t.el.focus(), 100), { once: true });
    expect(labels(await readOptions(run, b.el))).toEqual(["Red", "Blue"]);
    expect(t.clicked).toEqual([]);
  }, 20_000);
});

describe("Fix round 3b: a focus move's doubt is about that control only, and ends", () => {
  const CANT_TELL = "can't tell which list is its own";
  const labels = (r: { options: Array<{ label: string }> }) => r.options.map((o) => o.label);

  /** Six unnamed dropdowns on a page that focuses the next one right after each choice. */
  it.each([0, 500])("a form that moves the focus to the next dropdown after each choice is filled whole (lists at %i ms)", async (delayMs) => {
    const ds = Array.from({ length: 6 }, (_, i) => mountFake({ label: `Q${i}`, delayMs }));
    for (const [i, d] of ds.entries()) {
      const next = ds[i + 1];
      if (!next) continue;
      const o = new MutationObserver(() => d.picks.length && (o.disconnect(), later(() => next.el.focus(), 10)));
      o.observe(document.body, { childList: true, subtree: true, attributes: true });
      page.signal.addEventListener("abort", () => o.disconnect());
    }
    const r = await apply(Object.fromEntries(ds.map((d, i) => [`Q${i}`, "Yes"])), { run: start({ listMs: 1500 }) });
    expect([r.filled.length, ds.map((d) => d.picks)]).toEqual([6, ds.map(() => ["Yes"])]);
  }, 60_000);

  it("the doubt ends once the control has been without the focus for a widget's list time", async () => {
    const run = start({ listMs: 300 });
    document.body.insertAdjacentHTML("beforeend", `<label for="plain">Plain</label><input id="plain" type="text">`);
    input("plain").focus(); // a page script
    input("plain").blur();
    await new Promise((r) => setTimeout(r, 400));
    const b = mountFake({ label: "B", delayMs: 60 });
    expect(await reason(choose(run, b.el, ["Yes"]))).toBe("chose Yes");
  });

  it("but not while the control still has the focus", async () => {
    const run = start({ listMs: 300 });
    document.body.insertAdjacentHTML("beforeend", `<label for="plain">Plain</label><input id="plain" type="text">`);
    input("plain").focus(); // a page script; the widget below can't take the focus
    await new Promise((r) => setTimeout(r, 400));
    const box = document.createElement("div");
    box.innerHTML = `<span id="bl">B</span><div id="b" role="combobox" aria-labelledby="bl">Select One</div>`;
    document.body.append(box);
    const b = document.getElementById("b")!;
    const clicked: string[] = [];
    b.addEventListener("click", () => later(() => {
      const ul = document.createElement("ul");
      ul.setAttribute("role", "listbox");
      for (const t of ["Yes", "No"]) {
        const li = Object.assign(document.createElement("li"), { textContent: t });
        li.setAttribute("role", "option");
        li.addEventListener("click", () => (clicked.push(t), ul.remove()));
        ul.append(li);
      }
      document.body.append(ul);
    }, 60));
    expect(await choose(run, b, ["Yes"])).toEqual({ ok: false, reason: CANT_TELL });
    expect(clicked).toEqual([]);
  });

  it("the doubt on a dropdown ends once it was read through its own list", async () => {
    const run = start({ listMs: 2000 });
    const x = mountFake({ label: "X", delayMs: 60 });
    x.el.focus(); // a page script
    expect(labels(await readOptions(run, x.el))).toEqual(["Yes", "No"]);
    const c = mountFake({ label: "C", delayMs: 60 });
    expect(await reason(choose(run, c.el, ["No"]))).toBe("chose No");
    expect([x.picks, c.picks]).toEqual([[], ["No"]]);
  }, 20_000);

  /** A text box a page script focuses; it opens its own list, at body level, `ms` later (`stays`: no key or click closes it). */
  function focusBox(ms: number, o: { stays?: boolean } = {}) {
    document.body.insertAdjacentHTML("beforeend", `<label for="tb">Note</label><input id="tb" type="text">`);
    const el = input("tb");
    const clicked: string[] = [];
    let list: HTMLElement | null = null;
    el.addEventListener("focus", () => later(() => {
      list = document.createElement("ul");
      list.setAttribute("role", "listbox");
      for (const t of ["Yes", "No"]) {
        const li = Object.assign(document.createElement("li"), { textContent: t });
        li.setAttribute("role", "option");
        li.addEventListener("click", () => (clicked.push(t), list?.remove()));
        list.append(li);
      }
      document.body.append(list);
    }, ms), { once: true });
    if (!o.stays) document.addEventListener("mousedown", (e) => !list?.contains(e.target as Node) && list?.remove(), { signal: page.signal });
    return { el, clicked };
  }

  it("C (1): refused under a text box's doubt, its list seen and closed: the next ones fill once that doubt is over", async () => {
    const run = start({ listMs: 300 });
    const t = focusBox(60_000);
    const ds = Array.from({ length: 5 }, (_, i) => mountFake({ label: `D${i + 2}`, delayMs: 20 }));
    t.el.focus(); // a page script, after the field before
    expect(await choose(run, ds[0].el, ["Yes"])).toEqual({ ok: false, reason: CANT_TELL });
    await new Promise((r) => setTimeout(r, 350));
    for (const d of ds.slice(1)) expect(await reason(choose(run, d.el, ["Yes"]))).toBe("chose Yes");
    expect(ds.map((d) => d.picks)).toEqual([[], ["Yes"], ["Yes"], ["Yes"], ["Yes"]]);
  }, 20_000);

  it("C (2): refused for the text box's own list, then its own list comes after the give-up: the next one never takes it", async () => {
    const run = start({ listMs: 600 });
    const t = focusBox(100);
    let d2Late: (() => void) | null = null;
    const d2 = mountFake({ label: "D2", delayMs: 60_000 });
    d2.el.addEventListener("click", () => (d2Late = () => d2.openNow()), { once: true });
    const d3 = mountFake({ label: "D3", delayMs: 60_000 });
    t.el.focus(); // a page script
    expect(await choose(run, d2.el, ["Yes"])).toEqual({ ok: false, reason: CANT_TELL });
    later(() => d2Late?.(), 520);
    // D3 begins once the text box's doubt is over, within D2's own.
    await new Promise((r) => setTimeout(r, 470));
    expect((await choose(run, d3.el, ["Yes"])).ok).toBe(false);
    expect([t.clicked, d2.picks, d3.picks]).toEqual([[], [], []]);
  }, 20_000);

  it("C (2b): refused for a list that is still on show when it gives up: it stays owed", async () => {
    const run = start({ listMs: 300 });
    const t = focusBox(100, { stays: true });
    const d2 = mountFake({ label: "D2", delayMs: 60_000 });
    t.el.focus(); // a page script
    expect(await choose(run, d2.el, ["Yes"])).toEqual({ ok: false, reason: CANT_TELL });
    document.querySelector("ul[role=listbox]")?.remove();
    await new Promise((r) => setTimeout(r, 700));
    const d3 = mountFake({ label: "D3", delayMs: 20 });
    expect(await choose(run, d3.el, ["Yes"])).toEqual({ ok: false, reason: CANT_TELL });
    expect([t.clicked, d2.picks, d3.picks]).toEqual([[], [], []]);
  }, 20_000);

  // Round 4 (ruling A): A's second list comes while B waits to open, and is closed through A; B's own never comes.
  it("a script focuses a widget right after its own list was taken: a second list it opens is closed through it, never the next one's", async () => {
    const run = start({ listMs: 2000 });
    let reopen: (() => void) | null = null;
    const a = mountFake({ label: "A", delayMs: 20, onPick: () => later(() => (a.el.focus(), (reopen = () => a.openNow()), later(() => reopen?.(), 900)), 0) });
    const b = mountFake({ label: "B", delayMs: 60_000 });
    expect(await reason(choose(run, a.el, ["No"]))).toBe("chose No");
    expect(await choose(run, b.el, ["Yes"])).toEqual({ ok: false, reason: "its list didn't open" });
    expect([a.picks, b.picks, a.value, a.lists.length]).toEqual([["No"], [], "No", 0]);
  }, 20_000);

  it("COST, pinned: a page that focuses a text box after each choice leaves the dropdowns after it blank", async () => {
    const ds: ReturnType<typeof mountFake>[] = [];
    for (let i = 0; i < 6; i++) {
      document.body.insertAdjacentHTML("beforeend", `<label for="note${i}">Note ${i}</label><input id="note${i}" type="text">`);
      ds.push(mountFake({ label: `Q${i}` }));
    }
    ds.forEach((d, i) => {
      const o = new MutationObserver(() => d.picks.length && (o.disconnect(), later(() => input(`note${i + 1}`)?.focus(), 10)));
      o.observe(document.body, { childList: true, subtree: true, attributes: true });
      page.signal.addEventListener("abort", () => o.disconnect());
    });
    const r = await apply(Object.fromEntries(ds.map((_d, i) => [`Q${i}`, "Yes"])), { run: start({ listMs: 1500 }) });
    // A text box may open a list of its own on focus: nothing tells the next dropdown's list from it.
    expect(ds.map((d) => d.picks.length)).toEqual([1, 0, 0, 0, 0, 0]);
    expect(r.why("Q1")).toBe(CANT_TELL);
  }, 60_000);

  it("a control that kept the focus a long time: its list's time counts from when it lost it", async () => {
    const run = start({ listMs: 300 });
    const t = focusBox(450);
    t.el.focus(); // a page script; it keeps the focus longer than a list's time
    await new Promise((r) => setTimeout(r, 400));
    const b = mountFake({ label: "B", delayMs: 60_000 });
    expect((await choose(run, b.el, ["Yes"])).ok).toBe(false);
    expect([t.clicked, b.picks]).toEqual([[], []]);
  }, 20_000);

  it("a part of the widget the focus was moved to is the widget's own", async () => {
    const run = start({ listMs: 2000 });
    const b = mountFake({ label: "B", delayMs: 60 });
    const clear = Object.assign(document.createElement("button"), { type: "button", textContent: "Clear" });
    b.box.append(clear);
    clear.focus(); // a page script
    expect(await reason(choose(run, b.el, ["Yes"]))).toBe("chose Yes");
  }, 20_000);

  it("(g3) one refused under another's give-up stays in doubt too, though the list it refused closed", async () => {
    const run = start({ listMs: 150 });
    const a = mountFake({ label: "A", delayMs: 3000 });
    const c = mountFake({ label: "C", delayMs: 20 });
    const t0 = Date.now();
    expect((await choose(run, a.el, ["Maybe"])).ok).toBe(false);
    expect(await choose(run, c.el, ["Yes"])).toEqual({ ok: false, reason: CANT_TELL });
    // A's first list comes 3 s after its click, while A is chosen again: long after C's own time is over.
    await new Promise((r) => setTimeout(r, Math.max(0, t0 + 2850 - Date.now())));
    run.t.listMs = 400;
    // Two in doubt: A may no longer take a list that merely appears either.
    expect(await choose(run, a.el, ["Yes"])).toEqual({ ok: false, reason: CANT_TELL });
    expect([a.picks, c.picks]).toEqual([[], []]);
  }, 20_000);

  it("the Fill's own focus on a typeahead leaves the next dropdown's list its own", async () => {
    document.body.innerHTML = `<div><label for="loc">Location</label><input id="loc" type="text"><ul class="suggestions"></ul></div>`;
    const el = input("loc");
    const ul = document.querySelector("ul")!;
    el.addEventListener("input", () => later(() => {
      ul.innerHTML = `<li role="option">Paris, France</li>`;
      ul.querySelector("li")!.addEventListener("click", () => ((el.value = "Paris, France"), (ul.innerHTML = "")));
    }, 40));
    const run = start({ listMs: 2000 });
    expect(await reason(choose(run, el, ["Paris, France"]))).toBe("chose Paris, France");
    const b = mountFake({ label: "B", delayMs: 60 });
    expect(await reason(choose(run, b.el, ["Yes"]))).toBe("chose Yes");
  }, 20_000);

  it("a doubt on one control doesn't spare the next one's list to a third", async () => {
    const run = start({ listMs: 2000 });
    const a = mountFake({ label: "A", delayMs: 60, onPick: () => later(() => b.el.focus(), 10) });
    const b = mountFake({ label: "B", delayMs: 60_000 });
    const c = mountFake({ label: "C", delayMs: 60 });
    expect(await reason(choose(run, a.el, ["Yes"]))).toBe("chose Yes");
    // B has the focus and may still open a list: C can't tell its own from B's.
    expect(await choose(run, c.el, ["Yes"])).toEqual({ ok: false, reason: CANT_TELL });
    expect([b.picks, c.picks]).toEqual([[], []]);
  }, 20_000);
});

describe("Fix round 4: the end of a Fill, a focus that is gone, and a change already told", () => {
  /** The candidate opens a list of their own that closes on any Escape in the document (Radix-style layer). */
  function theirs() {
    document.body.insertAdjacentHTML("beforeend", `<button type="button" id="theirs">Pick</button>`);
    act(document.getElementById("theirs")!);
    document.body.insertAdjacentHTML("beforeend", `<div role="listbox" id="their-list"><div role="option">Mine</div></div>`);
    document.addEventListener("keydown", (k) => k.key === "Escape" && document.getElementById("their-list")?.remove(), { capture: true, signal: page.signal });
  }

  it("M1: while the candidate has a list open, our late named list is left open: no Escape that could close theirs", async () => {
    const run = watched();
    const a = mountFake({ label: "A", named: "before", delayMs: 60_000 });
    expect(await reason(choose(run, a.el, ["Yes"]))).toBe("its list didn't open");
    a.openNow();
    theirs();
    await settle(run);
    expect([a.lists.length, document.querySelectorAll("#their-list").length, a.picks]).toEqual([1, 1, []]);
  });

  it("M1: nor is one sent to a typeahead's late results", async () => {
    const run = watched();
    document.body.insertAdjacentHTML("beforeend", `<label for="loc">Location</label><div><input id="loc" type="text"><div class="dropdown-results"></div></div>`);
    const res = document.querySelector(".dropdown-results")!;
    input("loc").addEventListener("input", () => input("loc").value && later(() => (res.innerHTML = `<div>Lyon, France</div><div>Lyon, Georgia</div>`), 600));
    input("loc").addEventListener("keydown", (k) => k.key === "Escape" && res.replaceChildren());
    expect(await reason(choose(run, input("loc"), ["Lyon, France"]))).toBe("no option matches");
    theirs();
    await new Promise((done) => setTimeout(done, 400));
    await settle(run);
    expect([res.children.length, document.querySelectorAll("#their-list").length]).toEqual([2, 1]);
  });

  it("M3: a control removed while it has the focus is no longer in doubt once it is gone", async () => {
    const run = start({ listMs: 300 });
    document.body.insertAdjacentHTML("beforeend", `<div id="h"><label for="x">X</label><input id="x" type="text"></div>`);
    input("x").focus(); // a page script
    document.getElementById("h")!.innerHTML = `<label for="x">X</label><input id="x" type="text">`; // drawn again, without the focus
    await new Promise((done) => setTimeout(done, 400));
    const b = mountFake({ label: "B", delayMs: 60 });
    expect(await reason(choose(run, b.el, ["Yes"]))).toBe("chose Yes");
  });

  it("M3: one that lost the focus though the page swallowed the focusout is out of doubt from the next change on the page", async () => {
    const run = start({ listMs: 300 });
    window.addEventListener("focusout", (e) => e.stopImmediatePropagation(), { capture: true, signal: page.signal });
    document.body.insertAdjacentHTML("beforeend", `<label for="x">X</label><input id="x" type="text">`);
    input("x").focus(); // a page script
    input("x").blur();
    document.body.append(document.createElement("div")); // the page draws something
    await new Promise((done) => setTimeout(done, 400));
    const b = mountFake({ label: "B", delayMs: 60 });
    expect(await reason(choose(run, b.el, ["Yes"]))).toBe("chose Yes");
  });

  it("M1: no Escape to a typeahead's late results before another dropdown is read while the candidate has a list open", async () => {
    const run = watched();
    document.body.insertAdjacentHTML("beforeend", `<label for="loc">Location</label><div><input id="loc" type="text"><div class="dropdown-results"></div></div>`);
    const res = document.querySelector(".dropdown-results")!;
    input("loc").addEventListener("input", () => input("loc").value && later(() => (res.innerHTML = `<div>Lyon, France</div><div>Lyon, Georgia</div>`), 600));
    input("loc").addEventListener("keydown", (k) => k.key === "Escape" && res.replaceChildren());
    expect(await reason(choose(run, input("loc"), ["Lyon, France"]))).toBe("no option matches");
    theirs();
    await new Promise((done) => setTimeout(done, 400));
    const b = mountFake({ label: "B", named: "before", delayMs: 20 });
    await readOptions(run, b.el);
    expect([res.children.length, document.querySelectorAll("#their-list").length]).toEqual([2, 1]);
  });

  it("M3: but it is for a list's time from when it was seen gone", async () => {
    const run = start({ listMs: 2000 });
    document.body.insertAdjacentHTML("beforeend", `<div id="h"><label for="x">X</label><input id="x" type="text"></div>`);
    input("x").focus(); // a page script
    document.getElementById("h")!.innerHTML = `<label for="x">X</label><input id="x" type="text">`;
    const b = mountFake({ label: "B", delayMs: 60 });
    expect(await choose(run, b.el, ["Yes"])).toEqual({ ok: false, reason: "can't tell which list is its own" });
    expect(b.picks).toEqual([]);
  });

  it("M5: a change made while the page was read stays listed when the field is then skipped for another reason", async () => {
    document.body.innerHTML = `<label for="s">Country</label><select id="s"><option value="">-</option><option>Spain</option><option>Italy</option></select>`;
    const r = await apply({ Country: "France" }, { between: () => ((document.getElementById("s") as HTMLSelectElement).selectedIndex = 2) });
    expect([r.why("Country"), r.changed]).toEqual(["no option matches", [{ fieldId: "Country", by: "", before: "", after: "Italy" }]]);
  });
});
