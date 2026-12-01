/**
 * Undo in a dropdown: put back what it held before the Fill, through the widget itself. A label
 * is chosen again by the engine (choose.ts, with its proof); a blank comes back through the
 * hidden select, the widget's own clear control or chip removers, or an enabled empty option of
 * its own list. Under the same rules as choosing: own list, the candidate's touches stop it, and
 * what can't be proved returns false, so the panel can say "change it back by hand".
 */
import { awaitLate, awaitList, endWork, leave, openOwn, settleFor, startWork } from "./choice.ts";
import { choose, currentElement, kept, SHOW_MS, TOUCHED } from "./choose.ts";
import { popups, rows, until, type ChoiceRun, type Work } from "./lists.ts";
import { adapterFor, cleanText, committedChoices, displayedValue, fire, isDisabledOption, isPlaceholder, isPlaceholderOption, offersEmptyOption, type Adapter } from "./widgets.ts";

/** What a dropdown held before the Fill: its committed choices, none meaning blank. Text it only showed is never one. */
export function previousChoices(snap: { shown: string; choices?: string[] }): string[] {
  return snap.choices ?? [];
}

/**
 * What undo puts back in this dropdown; null when what it held before the Fill can't be known: it
 * proves only the choices this extension made (an input that shows its choice in the box), and it
 * showed real text that none of them was. Typed text is never a label to choose, nor proof of a blank.
 */
export function undoTarget(el: HTMLElement, snap: { shown: string; choices?: string[] }): string[] | null {
  const previous = previousChoices(snap);
  const shown = cleanText(snap.shown);
  return !previous.length && showsChoiceInBox(adapterFor(el)) && shown && !isPlaceholder(shown) ? null : previous;
}

const labels = (previous: string | string[]) => [previous].flat().map(cleanText).filter(Boolean);

/** A control that empties the whole widget. */
const CLEAR_ALL = '[class*="clear-indicator"],[class*="clearIndicator"],[class*="ClearIndicator"],.select2-selection__clear,[aria-label="Clear"],[aria-label="Clear all"],[title="Clear"],[title="Clear all"]';
/** The element around one chip, and its remove control. */
const CHIP_BOX = '[data-automation-id="selectedItem"],[class*="multi-value"]:not([class*="label"]):not([class*="remove"]),[class*="multiValue"]:not([class*="label"]):not([class*="remove"])';
const CHIP_LABEL = '[data-automation-id="selectedItem"],[class*="multi-value__label"],[class*="multiValue"] [class*="label"]';
const REMOVE = '[data-automation-id="DELETE_charm"],[class*="remove"],[class*="Remove"],[aria-label^="Remove"],[title^="Remove"]';

const clearAll = (el: HTMLElement) => adapterFor(el).root(el).querySelector<HTMLElement>(CLEAR_ALL);

/** The remove control of the chip showing `label`; null when there is none, or two such chips. */
function chipRemover(el: HTMLElement, label: string): HTMLElement | null {
  const chips = Array.from(adapterFor(el).root(el).querySelectorAll<HTMLElement>(CHIP_LABEL)).filter((c) => cleanText(c.textContent) === label);
  if (chips.length !== 1) return null;
  const box = chips[0].closest<HTMLElement>(CHIP_BOX) ?? chips[0];
  return box.querySelector<HTMLElement>(REMOVE);
}

const without = (a: string[], b: string[]) => a.filter((x) => !b.includes(x));
const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

/** Text in the box that isn't the choice (widgets whose box shows the choice keep it there). */
const showsChoiceInBox = (a: Adapter) => a.family === "aria" || a.family === "typeahead";
function strayText(el: HTMLElement, want: string[]): boolean {
  const a = adapterFor(el);
  if (!a.searchable) return false;
  const text = cleanText((el as HTMLInputElement).value);
  return showsChoiceInBox(a) ? text !== "" && text !== (want[0] ?? "") : text !== "" && !isPlaceholderOption(text);
}

/** A box showing the page's own blank row ("No Selection") is blank: what to leave in it, typing nothing. */
const blankText = (el: HTMLElement) => {
  const text = (el as HTMLInputElement).value ?? "";
  return isPlaceholderOption(cleanText(text)) ? text : "";
};

/** The widget holds exactly these choices, displays them, and has no other text in its box. */
function showsExactly(el: HTMLElement, want: string[]): boolean {
  const a = adapterFor(el);
  const chosen = committedChoices(el);
  if (!sameSet(chosen, want)) return false;
  const shown = (a.visible?.(el) ?? chosen).map(cleanText).filter((t) => t && !isPlaceholder(t));
  if (!sameSet(shown, want)) return false;
  if (!want.length && displayedValue(el)) return false;
  return !strayText(el, want);
}

/** The hidden select's options to set for these labels; null when one can't be. */
function selectionFor(select: HTMLSelectElement, want: string[]): boolean[] | null {
  const opts = Array.from(select.options);
  const usable = (o: HTMLOptionElement) => !o.disabled && !(o.parentElement as HTMLOptGroupElement | null)?.disabled;
  const label = (o: HTMLOptionElement) => cleanText(o.textContent);
  if (select.multiple) {
    if (!want.every((w) => opts.filter((o) => usable(o) && label(o) === w).length === 1)) return null;
    return opts.map((o) => usable(o) && want.includes(label(o)));
  }
  const at = want.length ? opts.findIndex((o) => usable(o) && label(o) === want[0]) : opts.findIndex((o) => usable(o) && (o.value === "" || isPlaceholderOption(label(o))));
  if (at < 0 || (want.length && opts.filter((o) => usable(o) && label(o) === want[0]).length > 1)) return null;
  return opts.map((_o, i) => i === at);
}

/**
 * True when this widget offers a way to hold `previous` again: a label it can choose, a clear
 * control, removable chips, a hidden select that has the options, or an empty option seen in its list.
 */
export function canUnchoose(el: HTMLElement, previous: string | string[]): boolean {
  const want = labels(previous);
  const a = adapterFor(el);
  if (!a.autoChoose) return false;
  const select = a.select?.(el);
  if (select) return selectionFor(select, want) !== null;
  const now = committedChoices(el);
  const extra = without(now, want);
  // Extra chips are removed (nothing to remove: what is missing is chosen again).
  const removable = extra.every((c) => chipRemover(el, c) !== null);
  if (!want.length) return removable || clearAll(el) !== null || offersEmptyOption(el);
  // Else a single choice replaces the one there.
  return removable || (want.length === 1 && extra.length === 1);
}

/**
 * Put back what the dropdown held: `previous` is its label, its labels, or "" for blank. False when
 * the widget offers no way back, the candidate used the page meanwhile, or the page didn't keep it.
 */
export async function unchoose(run: ChoiceRun, el: HTMLElement, previous: string | string[]): Promise<boolean> {
  const want = labels(previous);
  const cur = currentElement(el);
  if (!cur || !canUnchoose(cur, want)) return false;
  if (showsExactly(cur, want) && !popups(run).length) return true;
  const ok = await (adapterFor(cur).select?.(cur) ? putBackSelect(run, cur, want) : putBack(run, cur, want));
  return ok && (await prove(run, el, want));
}

/** Work on the widget outside choose(): the candidate's touches are watched, open lists settled first. */
async function step(run: ChoiceRun, el: HTMLElement, job: (work: Work) => Promise<boolean>): Promise<boolean> {
  const work = startWork(run, el, true);
  let ok = false;
  try {
    if (await settleFor(run, work, TOUCHED)) return false;
    ok = (await job(work)) && !work.tookOver;
    return ok;
  } finally {
    endWork(run, work, ok);
  }
}

const press = (control: HTMLElement) => fire(control, "pointerdown", "mousedown", "pointerup", "mouseup", "click");

async function putBack(run: ChoiceRun, el: HTMLElement, want: string[]): Promise<boolean> {
  const at = () => currentElement(el) ?? el;
  const extra = without(committedChoices(el), want);
  const removable = extra.length > 0 && extra.every((c) => chipRemover(el, c) !== null);
  // One choice in place of another: choosing replaces it.
  const replaces = !removable && extra.length === 1 && want.length === 1;
  if (!want.length && !extra.length) return true; // only text in its box: prove() tidies it
  if (!want.length && clearAll(el)) return step(run, el, async () => (press(clearAll(el)!), until(() => committedChoices(at()).length === 0, SHOW_MS)));
  if (removable) {
    for (const c of extra) {
      const removed = await step(run, el, async () => {
        const remover = chipRemover(at(), c);
        if (!remover) return false;
        press(remover);
        return until(() => !committedChoices(at()).includes(c), SHOW_MS);
      });
      if (!removed) return false;
    }
  } else if (!want.length) return pickEmpty(run, el);
  else if (extra.length && !replaces) return false;
  // What is missing is added to what the widget still holds.
  for (const label of without(want, committedChoices(at()))) {
    const r = await choose(run, at(), [label], { safeOnly: true, multiple: !replaces && committedChoices(at()).length > 0 });
    if (!r.ok) return false;
  }
  return true;
}

/** Blank through an enabled empty option of the widget's own list. */
function pickEmpty(run: ChoiceRun, el: HTMLElement): Promise<boolean> {
  const adapter = adapterFor(el);
  // A box that shows the choice keeps showing it when the empty option can't be had.
  const held = showsChoiceInBox(adapter) ? (committedChoices(el)[0] ?? "") : "";
  return step(run, el, async (work) => {
    const before = await openOwn(run, work, adapter, TOUCHED);
    if (typeof before === "string") return false;
    const wait = await awaitList(run, work, adapter, before, Date.now() + run.t.listMs);
    const row = wait.offer && !wait.reason ? rows(wait.offer.list.els).find((r) => isPlaceholderOption(cleanText(r.textContent)) && !isDisabledOption(r)) : undefined;
    if (wait.offer) work.final = true;
    if (!row || work.tookOver) {
      await leave(run, adapter, { el, lists: wait.lists }, held);
      if (!wait.offer && !work.tookOver) await awaitLate(run, el);
      return false;
    }
    press(row);
    const blank = await until(() => committedChoices(currentElement(el) ?? el).length === 0, SHOW_MS);
    const now = currentElement(el) ?? el;
    await leave(run, adapter, { el: now, lists: wait.lists }, blank ? blankText(now) : held);
    return blank;
  });
}

/** Set the hidden select behind the widget, and tell the page. */
function putBackSelect(run: ChoiceRun, el: HTMLElement, want: string[]): Promise<boolean> {
  return step(run, el, async () => {
    const select = adapterFor(el).select!(el)!;
    const target = selectionFor(select, want);
    if (!target) return false;
    Array.from(select.options).forEach((o, i) => (o.selected = target[i]));
    for (const type of ["input", "change"]) select.dispatchEvent(new run.doc.defaultView!.Event(type, { bubbles: true }));
    return true;
  });
}

/** The page shows exactly the earlier choices and keeps them without the focus; no list open, no text left. */
function prove(run: ChoiceRun, el: HTMLElement, want: string[]): Promise<boolean> {
  return step(run, el, async () => {
    const now = () => currentElement(el);
    const shows = () => {
      const cur = now();
      return cur !== null && showsExactly(cur, want);
    };
    const cur = now();
    if (!cur) return false;
    const adapter = adapterFor(cur);
    const held = showsChoiceInBox(adapter) ? (want[0] ?? "") : want.length ? "" : blankText(cur);
    if (popups(run).length || strayText(cur, want)) await leave(run, adapter, { el: cur }, held);
    if (run.doc.activeElement && adapter.root(cur).contains(run.doc.activeElement)) (run.doc.activeElement as HTMLElement).blur();
    return kept(shows, run.t.keepMs);
  });
}
