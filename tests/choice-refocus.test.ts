// Fix round 4: a control this run knows may still show a list of its own (a dropdown it chose in that takes
// the focus back, a text box it wrote): that list is closed through it and waited out before the next dropdown
// opens. It is never the next dropdown's, and never a reason to leave the rest of the form blank.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { choose, readOptions, startRun, type ChoiceRun, type ChoiceTimings } from "../src/core/choice.ts";
import { extractFields } from "../src/core/fields.ts";
import { applyAssignments } from "../src/core/fill.ts";
import type { Assignment } from "../src/core/ruleMatcher.ts";
import { fakes, mountFake } from "./fakes.ts";

/** The reviewer's timings (zz-focus probe): a list's time of 1.5 s. */
const T: ChoiceTimings = { listMs: 1500, stableMs: 40, keepMs: 300, settleMs: 160, probeBudgetMs: 20_000, chooseMs: 6000 };
const runs: ChoiceRun[] = [];
const start = (t: Partial<ChoiceTimings> = {}) => {
  const run = startRun(document, { ...T, ...t });
  runs.push(run);
  return run;
};
const reason = async (p: ReturnType<typeof choose>) => {
  const r = await p;
  return r.ok ? `chose ${r.label}` : r.reason;
};

/** What a test's page does late ends with the test. */
let page = new AbortController();
const later = (f: () => void, ms: number) => {
  const { signal } = page;
  setTimeout(() => signal.aborted || f(), ms);
};
/** Once `d` was chosen in, run `f` (`ms` later). */
const afterPick = (d: ReturnType<typeof mountFake>, f: () => void, ms: number) => {
  const o = new MutationObserver(() => d.picks.length && (o.disconnect(), later(f, ms)));
  o.observe(document.body, { childList: true, subtree: true, attributes: true });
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
});

async function fill(answers: Record<string, string>, t: Partial<ChoiceTimings> = {}) {
  const run = start(t);
  const fields = extractFields(document);
  const of = (label: string) => fields.find((f) => f.label === label)!;
  const assignments: Assignment[] = Object.entries(answers).map(([label, value]) => ({ fieldId: of(label).id, value, source: "llm", origin: "cv", confidence: "high" }));
  const r = await applyAssignments(document, fields, assignments, null, undefined, run);
  const label = (id: string) => fields.find((f) => f.id === id)!.label;
  return { filled: r.filled.map(label), why: (l: string) => r.skipped.find((s) => s.fieldId === of(l).id)?.reason, changed: r.changed.map((c) => ({ ...c, fieldId: label(c.fieldId) })) };
}

describe("I1: dropdowns that take the focus back after a choice (WAI-ARIA listbox pattern)", () => {
  // The reviewer's refocus table: every configuration fills the whole form.
  for (const button of [true, false])
    for (const delayMs of [0, 500])
      for (const back of [0, 400])
        it(`${button ? "button" : "input"} widgets take the focus back ${back} ms after a choice (lists at ${delayMs} ms): 6/6`, async () => {
          const ds = Array.from({ length: 6 }, (_, i) => mountFake({ label: `Q${i}`, delayMs, button }));
          for (const d of ds) afterPick(d, () => d.el.focus(), back);
          const r = await fill(Object.fromEntries(ds.map((_, i) => [`Q${i}`, "Yes"])));
          expect([r.filled.length, ds.map((d) => d.picks), r.changed]).toEqual([6, ds.map(() => ["Yes"]), []]);
        }, 60_000);

  it("a second list the widget opens on taking the focus back is closed through it; the next one fills from its own", async () => {
    const run = start();
    const a = mountFake({ label: "A", delayMs: 20 });
    afterPick(a, () => (a.el.focus(), later(() => a.openNow(), 300)), 0);
    const b = mountFake({ label: "B", delayMs: 60 });
    expect(await reason(choose(run, a.el, ["No"]))).toBe("chose No");
    expect(await reason(choose(run, b.el, ["Yes"]))).toBe("chose Yes");
    expect([a.picks, a.value, a.lists.length, b.picks]).toEqual([["No"], "No", 0, ["Yes"]]);
  }, 20_000);

  it("it takes the focus back while the next one waits for its list: that one is opened again once the first one's time is over", async () => {
    const run = start();
    const a = mountFake({ label: "A", delayMs: 20 });
    afterPick(a, () => (a.el.focus(), later(() => a.openNow(), 300)), 400);
    const b = mountFake({ label: "B", delayMs: 500 });
    expect(await reason(choose(run, a.el, ["No"]))).toBe("chose No");
    expect(await reason(choose(run, b.el, ["Yes"]))).toBe("chose Yes");
    expect([a.picks, a.value, a.lists.length, b.picks]).toEqual([["No"], "No", 0, ["Yes"]]);
  }, 20_000);

  it("its list re-appears each time it is closed, while the next one is left and opened again: only ever closed through it, never clicked", async () => {
    const run = start();
    const a = mountFake({ label: "A", delayMs: 20 });
    let shown = 0;
    afterPick(a, () => {
      a.el.focus();
      // The page draws A's list again whenever it is gone, for a list's time after the focus came back.
      const until = Date.now() + T.listMs - 100;
      const redraw = () => {
        if (Date.now() > until) return;
        if (!a.lists.length) (shown++, a.openNow());
        later(redraw, 100);
      };
      later(redraw, 300);
    }, 400);
    const b = mountFake({ label: "B", delayMs: 500 });
    expect(await reason(choose(run, a.el, ["No"]))).toBe("chose No");
    expect(await reason(choose(run, b.el, ["Yes"]))).toBe("chose Yes");
    expect([a.picks, a.value, a.lists.length, b.picks]).toEqual([["No"], "No", 0, ["Yes"]]);
    expect(shown).toBeGreaterThan(1);
  }, 20_000);

  it("a second list that closes only on Escape to its own widget is closed that way, and the next one fills", async () => {
    const run = start();
    const a = mountFake({ label: "A", delayMs: 20, closes: ["escape"] });
    afterPick(a, () => (a.el.focus(), later(() => a.openNow(), 300)), 0);
    const b = mountFake({ label: "B", delayMs: 60 });
    expect(await reason(choose(run, a.el, ["No"]))).toBe("chose No");
    expect(await reason(choose(run, b.el, ["Yes"]))).toBe("chose Yes");
    expect([a.picks, a.lists.length, b.picks]).toEqual([["No"], 0, ["Yes"]]);
  }, 20_000);

  it("a widget that took the focus back is not waited out for its own sake: chosen in again at once", async () => {
    const run = start();
    const a = mountFake({ label: "A", delayMs: 20 });
    afterPick(a, () => a.el.focus(), 0);
    expect(await reason(choose(run, a.el, ["No"]))).toBe("chose No");
    const t0 = Date.now();
    expect(await reason(choose(run, a.el, ["Yes"]))).toBe("chose Yes");
    expect(Date.now() - t0).toBeLessThan(T.listMs);
  }, 20_000);

  it("refused again after its one retry, and its own list never came: its late list is nobody's for the rest of the Fill", async () => {
    const run = start({ listMs: 600 });
    const a = mountFake({ label: "A", delayMs: 20 });
    afterPick(a, () => (a.el.focus(), later(() => a.openNow(), 50)), 400);
    const b = mountFake({ label: "B", delayMs: 4000 });
    const c = mountFake({ label: "C", delayMs: 60_000 });
    const t0 = Date.now();
    expect(await reason(choose(run, a.el, ["No"]))).toBe("chose No");
    expect((await choose(run, b.el, ["Yes"])).ok).toBe(false);
    // B's late list comes about 4 s after its first click, also after a list's time from its give-up: C is at work then.
    await new Promise((r) => setTimeout(r, Math.max(0, t0 + 4000 - Date.now())));
    expect(await choose(run, c.el, ["Yes"])).toEqual({ ok: false, reason: "can't tell which list is its own" });
    expect([a.picks, b.picks, c.picks]).toEqual([["No"], [], []]);
  }, 20_000);

  it("a widget that keeps taking the focus back is refused, never taken from", async () => {
    const run = start({ listMs: 400 });
    const a = mountFake({ label: "A", delayMs: 20 });
    // Whatever takes the focus from it, it takes it back, and opens a list each time.
    afterPick(a, () => {
      a.el.focus();
      a.el.addEventListener("blur", () => later(() => (a.el.focus(), a.openNow()), 10));
    }, 0);
    const b = mountFake({ label: "B", delayMs: 60 });
    expect(await reason(choose(run, a.el, ["No"]))).toBe("chose No");
    expect(await choose(run, b.el, ["Yes"])).toEqual({ ok: false, reason: "more than one list opened" });
    expect([a.picks, a.value, b.picks]).toEqual([["No"], "No", []]);
  }, 20_000);

  it("reading next to a widget that keeps taking the focus back: refused after one retry, in bounded time", async () => {
    const run = start({ listMs: 400 });
    const a = mountFake({ label: "A", delayMs: 20 });
    expect((await readOptions(run, a.el)).options.length).toBe(2);
    // It opens nothing more, but whatever takes the focus from it, it takes it back.
    a.el.focus();
    a.el.addEventListener("blur", () => later(() => a.el.focus(), 10));
    const b = mountFake({ label: "B", delayMs: 60 });
    const t0 = Date.now();
    expect(await readOptions(run, b.el)).toEqual({ options: [], completeness: "unknown", reason: "can't tell which list is its own" });
    expect(Date.now() - t0).toBeLessThan(4000);
    expect([a.picks, b.picks]).toEqual([[], []]);
  }, 20_000);
});

describe("I2: a text box the Fill wrote may show suggestions late", () => {
  /** A plain text box (no role) that shows suggestions at body level 300 ms after each input; `closes`: also on Escape in it or a click outside. */
  function country(closes: boolean) {
    document.body.insertAdjacentHTML("beforeend", `<label for="c">Country</label><input id="c" type="text">`);
    const c = document.getElementById("c") as HTMLInputElement;
    const remove = () => document.getElementById("sugg")?.remove();
    c.addEventListener("input", () =>
      later(() => {
        if (document.getElementById("sugg")) return;
        const ul = document.createElement("ul");
        ul.id = "sugg";
        ul.setAttribute("role", "listbox");
        for (const t of ["United Kingdom", "United States"]) {
          const li = Object.assign(document.createElement("li"), { textContent: t });
          li.setAttribute("role", "option");
          li.addEventListener("click", () => ((c.value = t), remove()));
          ul.append(li);
        }
        document.body.append(ul);
      }, 300),
    );
    if (closes) {
      c.addEventListener("keydown", (e) => e.key === "Escape" && remove());
      document.addEventListener("mousedown", (e) => e.target !== c && !document.getElementById("sugg")?.contains(e.target as Node) && remove(), { signal: page.signal });
    }
    return { el: c, open: () => document.getElementById("sugg") !== null };
  }

  it("a select the Fill wrote opens nothing: the dropdown after it isn't kept waiting", async () => {
    document.body.insertAdjacentHTML("beforeend", `<label for="s">Size</label><select id="s"><option value="">-</option><option>Small</option><option>Large</option></select>`);
    const d = mountFake({ label: "Residence", options: ["United Kingdom", "France"], delayMs: 60 });
    const t0 = Date.now();
    const r = await fill({ Size: "Large", Residence: "France" });
    expect([r.filled, d.picks]).toEqual([["Size", "Residence"], ["France"]]);
    expect(Date.now() - t0).toBeLessThan(T.listMs);
  }, 30_000);

  for (const button of [false, true]) {
    it(`Country's suggestions that nothing closes are never Residence's (${button ? "button" : "input"} dropdown)`, async () => {
      const c = country(false);
      const d = mountFake({ label: "Residence", options: ["United Kingdom", "United States", "France"], delayMs: 1200, button });
      const r = await fill({ Country: "United States", Residence: "United Kingdom" });
      expect([c.el.value, d.picks, r.filled, r.changed]).toEqual(["United States", [], ["Country"], []]);
    }, 30_000);

    it(`Country's suggestions are closed and waited out, then Residence fills from its own list (${button ? "button" : "input"} dropdown)`, async () => {
      const c = country(true);
      const d = mountFake({ label: "Residence", options: ["United Kingdom", "United States", "France"], delayMs: 1200, button });
      const r = await fill({ Country: "United States", Residence: "United Kingdom" });
      expect([c.el.value, d.picks, r.filled, r.changed, c.open()]).toEqual(["United States", ["United Kingdom"], ["Country", "Residence"], [], false]);
    }, 30_000);
  }
});
