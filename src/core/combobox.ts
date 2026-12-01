/** One dropdown on its own, without a Fill around it: the choice engine does the work. */
import { choose, readOptions, startRun } from "./choice.ts";
import type { FieldOption } from "./fields.ts";
import { displayedValue } from "./widgets.ts";

/** The choice the widget currently shows, or "" when nothing is chosen. */
export const comboDisplayValue = displayedValue;

/** Open the widget, read the options it offers, close it again. Null when none can be read. */
export async function probeOptions(el: HTMLElement): Promise<FieldOption[] | null> {
  const run = startRun(el.ownerDocument);
  const { options } = await readOptions(run, el).finally(() => run.end());
  return options.length ? options : null;
}

/**
 * Choose `value` in the widget: one wording, or several of the same answer (the likeliest first).
 * Returns the label chosen, or null. The engine matches by itself; `_match` is only kept for callers.
 */
export async function fillCombobox(el: HTMLElement, value: string | string[], _match?: unknown): Promise<string | null> {
  const run = startRun(el.ownerDocument);
  const result = await choose(run, el, [value].flat()).finally(() => run.end());
  return result.ok ? result.label : null;
}
