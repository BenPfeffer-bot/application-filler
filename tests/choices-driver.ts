// Loads a choices fixture page in jsdom and drives its widgets as a person would, for
// choices-fixtures.test.ts and choices-engines.test.ts. Needs fake timers.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { vi } from "vitest";
import type { ControlState } from "../bench/choices-entry.ts";

export const FORMS = join(import.meta.dirname, "../bench/fixtures/forms");
export const FAMILIES = ["workday", "successfactors", "successfactors-recorded", "select2", "bootstrap-select", "react-select", "aria"];
const LIB = join(FORMS, "lib/choices.js");
export const page = (family: string) => join(FORMS, "choices", `${family}.html`);
/** Everything in the folder, so a page added later is scanned too. */
export const FILES = [...readdirSync(join(FORMS, "choices"), { recursive: true, encoding: "utf8" }).filter((f) => /\.\w+$/.test(f)).map((f) => join(FORMS, "choices", f)), LIB];
export const read = (file: string) => (existsSync(file) ? readFileSync(file, "utf8") : "");

export const state = () => (window as unknown as { __state: Record<string, ControlState> }).__state;
export const snapshot = (): ControlState[] => Object.values(state()).map((c) => ({ ...c }));
export const find = (label: string) => Object.entries(state()).find(([, c]) => c.label === label)!;

/** Build a fixture page in jsdom: its own body, then its scripts, with the given delay. */
export function load(family: string, delay = 0) {
  history.replaceState(null, "", `/?delay=${delay}`);
  const html = read(page(family));
  const parsed = new DOMParser().parseFromString(html, "text/html");
  const inline = Array.from(parsed.querySelectorAll("script:not([src])"), (s) => s.textContent).join("\n");
  parsed.querySelectorAll("script").forEach((s) => s.remove());
  document.body.innerHTML = parsed.body.innerHTML;
  new Function(read(LIB))();
  new Function(inline)();
}

const mouse = (el: Element, ...types: string[]) => types.forEach((t) => el.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true })));
export const press = (el: Element) => mouse(el, "mousedown", "mouseup", "click");
export const key = (el: Element, k: string, keyCode: number) => el.dispatchEvent(new KeyboardEvent("keydown", { key: k, keyCode, bubbles: true }));
export const type = (el: HTMLInputElement, text: string) => {
  el.value = text;
  el.dispatchEvent(new Event("input", { bubbles: true }));
};
export const options = () => Array.from(document.querySelectorAll<HTMLElement>('[role="option"]'));
export const option = (label: string) => options().find((o) => o.textContent === label)!;

const PLACEHOLDERS = ["", "Select", "Select One", "Select an option", "No Selection"];
export const row = (k: string) => document.querySelector<HTMLElement>(`[data-fixture="${k}"]`)!;
/** The part of a control that opens its list. */
export const opener = (k: string) => row(k).querySelector<HTMLElement>(":is(input[role=combobox],input[data-uxi-widget-type=selectinput],button[role=combobox],button[aria-haspopup=listbox],input[role=searchbox],span[role=combobox])")!;
/** Open a control's list and wait for all that arrives by itself; the options it shows, without its "nothing chosen" row. */
export function openList(k: string): HTMLElement[] {
  const earlier = new Set(options()); // Workday's pills, and menus bootstrap-select leaves in the page
  const el = opener(k);
  press(el);
  el.focus();
  vi.advanceTimersByTime(1500);
  return options().filter((o) => !earlier.has(o) && !PLACEHOLDERS.includes(o.textContent!.trim()));
}
