// Speed (c): a list that Escape doesn't close by stableMs gets the click outside then, not a closing step
// (settleMs / 4) later. The button, which can open a list again, still waits a whole step after that.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readOptions, startRun, type ChoiceRun, type ChoiceTimings } from "../src/core/choice.ts";
import { fakes, mountFake } from "./fakes.ts";

const T: ChoiceTimings = { listMs: 1500, stableMs: 40, keepMs: 300, settleMs: 2000, probeBudgetMs: 20_000, chooseMs: 6000 };
const runs: ChoiceRun[] = [];
const start = () => {
  const run = startRun(document, T);
  runs.push(run);
  return run;
};
const lists = () => document.querySelectorAll('[role="listbox"]').length;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  document.body.innerHTML = "<form id='form'></form>";
  fakes.length = 0;
});
afterEach(() => {
  runs.splice(0).forEach((r) => r.end());
  vi.useRealTimers();
});

/** Counts what reaches the page: Escapes and clicks on the widget, clicks anywhere else. */
function watch(el: HTMLElement) {
  const seen = { escape: 0, escapeAt: 0, widgetClicks: 0, outside: 0, outsideAt: 0 };
  el.addEventListener("keydown", (e) => e.key === "Escape" && (seen.escape++, (seen.escapeAt ||= Date.now())));
  el.addEventListener("click", () => seen.widgetClicks++);
  document.addEventListener("mousedown", (e) => e.target !== el && !(e.target as Element).closest?.('[role="listbox"]') && (seen.outside++, (seen.outsideAt ||= Date.now())), true);
  return seen;
}

it("a list that Escape doesn't close gets the click outside once stableMs passed, not a closing step later", async () => {
  const run = start();
  const d = mountFake({ label: "A", closes: ["outside"] }, document.getElementById("form")!);
  const seen = watch(d.el);
  const p = readOptions(run, d.el);
  await vi.advanceTimersByTimeAsync(3000);
  expect((await p).options.length).toBe(2);
  expect([lists(), seen.escape, seen.outside, seen.widgetClicks]).toEqual([0, 1, 1, 1]);
  // A closing step is settleMs / 4 = 500 ms.
  expect(seen.outsideAt - seen.escapeAt).toBeGreaterThanOrEqual(T.stableMs);
  expect(seen.outsideAt - seen.escapeAt).toBeLessThan(100);
});

for (const closingMs of [150, 300, 480])
  it(`a list still closing ${closingMs} ms after Escape gets exactly one click outside, no click on its button, and nothing else changes`, async () => {
    const run = start();
    const d = mountFake({ label: "A", button: true, closes: [] }, document.getElementById("form")!);
    // Escape is obeyed, but the list takes a while to go (an exit animation).
    d.el.addEventListener("keydown", (e) => e.key === "Escape" && setTimeout(() => document.querySelectorAll('[role="listbox"]').forEach((l) => l.remove()), closingMs));
    const other = document.createElement("input");
    other.value = "kept";
    document.getElementById("form")!.append(other);
    const seen = watch(d.el);
    const p = readOptions(run, d.el);
    await vi.advanceTimersByTimeAsync(3000);
    expect((await p).options.map((o) => o.label)).toEqual(["Yes", "No"]);
    // One click opened it; none closed it.
    expect([lists(), seen.escape, seen.outside, seen.widgetClicks]).toEqual([0, 1, 1, 1]);
    expect([d.picks, d.value, d.el.textContent, other.value]).toEqual([[], "", "Select One", "kept"]);
  });
