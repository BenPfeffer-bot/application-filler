// Speed: a wait ends when what it waits for is proven, never while a case it guards against could still come.
// 1. A list unchanged for stableMs, or a choice kept for keepMs, is seen so at that moment, not a poll later.
// 2. Probes that kept a shortcut out (a widget that named its first list is not trusted to name its next one).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { awaitList, choose, readOptions, startRun, startWork, listsNow, type ChoiceRun, type ChoiceTimings } from "../src/core/choice.ts";
import { kept } from "../src/core/choose.ts";
import { adapterFor } from "../src/core/widgets.ts";
import { fakes, mountFake } from "./fakes.ts";

/** choice-refocus's timings: a list's time of 1.5 s. */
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

let page = new AbortController();
const later = (f: () => void, ms: number) => {
  const { signal } = page;
  setTimeout(() => signal.aborted || f(), ms);
};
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
  vi.useRealTimers();
});

describe("a widget that named its own list takes the focus back: still waited out", () => {
  it("its second list, drawn where it names it while the next one waits for its own, is never the next one's: closed through it", async () => {
    const run = start();
    const a = mountFake({ label: "A", delayMs: 20, named: "open" });
    afterPick(a, () => (a.el.focus(), later(() => a.openNow(), 300)), 400);
    const b = mountFake({ label: "B", delayMs: 500 });
    expect(await reason(choose(run, a.el, ["No"]))).toBe("chose No");
    expect(await reason(choose(run, b.el, ["Yes"]))).toBe("chose Yes");
    expect([a.picks, a.value, a.lists.length, b.picks]).toEqual([["No"], "No", 0, ["Yes"]]);
  }, 20_000);

  it("its second list comes before the next one's own, which is named too: the next one fills from its own", async () => {
    const run = start();
    const a = mountFake({ label: "A", delayMs: 20, named: "before" });
    afterPick(a, () => (a.el.focus(), later(() => a.openNow(), 100)), 0);
    const b = mountFake({ label: "B", delayMs: 500, named: "open" });
    expect(await reason(choose(run, a.el, ["No"]))).toBe("chose No");
    expect(await reason(choose(run, b.el, ["Yes"]))).toBe("chose Yes");
    expect([a.picks, a.lists.length, b.picks]).toEqual([["No"], 0, ["Yes"]]);
  }, 20_000);

  it("one that named its first list but shows a second named by nothing: that list is never the next one's", async () => {
    const run = start();
    const a = mountFake({ label: "A", delayMs: 20, named: "open" });
    // On taking the focus back, the page draws a list of its own in the body, named by nothing.
    let stray: HTMLElement | null = null;
    afterPick(a, () => {
      a.el.focus();
      later(() => {
        stray = document.createElement("div");
        stray.setAttribute("role", "listbox");
        for (const t of ["Yes", "No"]) {
          const row = Object.assign(document.createElement("div"), { textContent: t });
          row.setAttribute("role", "option");
          row.addEventListener("click", () => a.picks.push(`stray ${t}`));
          stray.append(row);
        }
        document.body.append(stray);
      }, 300);
    }, 0);
    const b = mountFake({ label: "B", delayMs: 900 });
    expect(await reason(choose(run, a.el, ["No"]))).toBe("chose No");
    const r = await choose(run, b.el, ["Yes"]);
    // Its first list was named; this one isn't: it is waited out like any other, never clicked for B.
    expect(a.picks).toEqual(["No"]);
    if (r.ok) expect(b.picks).toEqual(["Yes"]);
    else expect(b.picks).toEqual([]);
  }, 20_000);
});

describe("waits end at their deadline, not at the next poll (fake time)", () => {
  const fake = () => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });

  it("a list shown at once is read once it was unchanged for stableMs", async () => {
    fake();
    const run = start({ stableMs: 120 });
    const d = mountFake({ label: "A" });
    // Read once the Escape that closes it after the read is sent: that comes at once.
    let readAt = 0;
    d.el.addEventListener("keydown", () => (readAt ||= Date.now()));
    const t0 = Date.now();
    const p = readOptions(run, d.el);
    await vi.advanceTimersByTimeAsync(1000);
    expect((await p).options.map((o) => o.label)).toEqual(["Yes", "No"]);
    // Polls every 50 ms would see it at 150 ms.
    expect(d.opens).toBe(1);
    expect(readAt - t0).toBeGreaterThanOrEqual(120);
    expect(readAt - t0).toBeLessThan(150);
  });

  it("a wait told to look for a better list keeps polling, unhurried, until its end", async () => {
    fake();
    const run = start({ stableMs: 120 });
    const d = mountFake({ label: "A" });
    const work = startWork(run, d.el);
    const before = listsNow(document);
    d.el.click();
    let looks = 0;
    const p = awaitList(run, work, adapterFor(d.el), before, Date.now() + 1000, { enough: () => (looks++, false) });
    await vi.advanceTimersByTimeAsync(2000);
    const w = await p;
    expect(w.offer?.options.map((o) => o.label)).toEqual(["Yes", "No"]);
    // Once a poll per 50 ms from 120 ms on to the end and its settling time: never a tight loop.
    expect(looks).toBeGreaterThan(5);
    expect(looks).toBeLessThan(40);
  });

  it("a choice is kept once it was shown for keepMs", async () => {
    fake();
    const t0 = Date.now();
    let at = 0;
    const p = kept(() => true, 120).then((ok) => ((at = Date.now()), ok));
    await vi.advanceTimersByTimeAsync(500);
    expect(await p).toBe(true);
    expect(at - t0).toBe(120);
  });

  it("a choice never shown is given up after SHOW_MS, looked at once a poll, never in a tight loop", async () => {
    fake();
    let looks = 0;
    const p = kept(() => (looks++, false), 120);
    await vi.advanceTimersByTimeAsync(3000);
    expect(await p).toBe(false);
    expect(looks).toBeGreaterThan(10);
    expect(looks).toBeLessThan(40);
  });
});
