/**
 * The choice engine: reads a dropdown's options from its own list, or not at all. A list that
 * can't be proven to belong to the widget is never read, so one question's options are never
 * offered for another. A stop concerns that field only.
 */
import { isVisible, type Completeness, type FieldOption } from "./fields.ts";
import { CHOOSE_MS, closeLists, same, closeResults, lateResults, isOffPage, isOwn, isStyledAway, LISTBOX, listsIn, openLists, ownIds, ownLists, POLL_MS, popups, rows as rowsOf, sleep, TEXT_CONTROL, theirsOpen, until, TIMINGS, type ChoiceRun, type ChoiceTimings, type List, type Opener, type Work } from "./lists.ts";
import { adapterFor, backedOptions, cleanText, elementsById, findComboboxes, isDisabledOption, isPlaceholderOption, namedIds, typeText, type Adapter } from "./widgets.ts";

export { TIMINGS, type ChoiceRun, type ChoiceTimings } from "./lists.ts";

export interface RunOptions {
  /** Which events count as the candidate's own input (overridable for tests, like answer capture's). */
  isUserEvent?: (e: Event) => boolean;
}

export interface OptionList {
  options: FieldOption[];
  completeness: Completeness;
  reason?: string;
}

export function startRun(doc: Document, t: Partial<ChoiceTimings> = {}, opts: RunOptions = {}): ChoiceRun {
  const there = listsNow(doc);
  const run: ChoiceRun = {
    doc,
    t: { ...TIMINGS, chooseMs: CHOOSE_MS, ...t },
    unnamedTimedOut: false,
    doubtOf: null,
    spentMs: 0,
    visibleBefore: there,
    listboxesBefore: new Set(doc.querySelectorAll(LISTBOX)),
    closedBefore: new Set([...there].filter((e) => !rowsOf([e as HTMLElement], (l) => !isStyledAway(l)).length)),
    offPageBefore: new Set([...there].filter((e) => isOffPage(e as HTMLElement))),
    opened: new Set(),
    work: null,
    picked: new Map(),
    optionLists: new WeakSet(),
    optionPlaces: [],
    touched: new Map(),
    touchCount: 0,
    touches: 0,
    timedOut: null,
    focusedAway: new Map(),
    ours: new Set(),
    typedIn: new Map(),
    end: () => {},
  };
  const stop = watchCandidate(run, opts.isUserEvent ?? ((e) => e.isTrusted));
  live.add(run);
  run.end = () => (stop(), live.delete(run));
  return run;
}

/** Runs under way: what the Fill writes is theirs to know. */
const live = new Set<ChoiceRun>();

export function startWork(run: ChoiceRun, el: HTMLElement, choosing = false): Work {
  return (run.work = { el, choosing, tookOver: false, inOwn: false, asked: false, began: Date.now(), refused: null, took: false, named: false, pending: false, final: false });
}

/**
 * A list may still come that nobody names, `el`'s if it is known: from now on an unnamed list that
 * appears proves nothing, except to `el` while it is the only widget in doubt. The one place that says so.
 */
function doubt(run: ChoiceRun, el: HTMLElement | null): void {
  run.doubtOf = el && (!run.unnamedTimedOut || run.doubtOf === el) ? el : null;
  run.unnamedTimedOut = true;
}

/** Work on a widget is over. Unless everything asked of it is known to be answered, its list may still come. */
export function endWork(run: ChoiceRun, work: Work, ok: boolean): void {
  run.work = null;
  if (!work.asked || (!work.pending && (ok || work.final))) return;
  // The list it refused for another control's sake came and is gone: if it was its own, nothing of it
  // is still to come; if not, its own may still come for a list's time, as a control that lost the focus.
  if (work.refused?.every((r) => !openLists(run.doc).some((l) => same(l, r)))) run.focusedAway.set(work.el, Date.now());
  else if (!work.named) doubt(run, work.el);
  if (!work.tookOver) run.timedOut = work.el;
}

/** Leave the widget as it was found: list closed, its box holding the text it `held`. */
export async function leave(run: ChoiceRun, adapter: Adapter, opener: Opener, held = ""): Promise<void> {
  const { el } = opener;
  // First the text: some widgets take their highlighted row when they lose the focus with text in them.
  const clear = () => {
    if (!adapter.searchable || (el as HTMLInputElement).value === held) return false;
    typeText(el as HTMLInputElement, held);
    return true;
  };
  const typed = clear();
  await closeLists(run, el, opener);
  if (!clear() && !typed) return; // closing can put text back
  el.blur();
  if (popups(run).length) await closeLists(run, el, { el }); // typing reopens menus
}

// The candidate

/** Hosts of the review panel, the inline card and the suggestion card (src/ui). */
export const OWN_UI_IDS = ["application-filler-review", "application-filler-inline", "application-filler-suggest"];
const OWN_UI = OWN_UI_IDS.map((id) => `#${id}`).join(",");

/** A focus move this soon after real input is the candidate's. */
const JUST_BEFORE_MS = 300;

/** What a touch can act on, or the focus be on: anything else is page background. */
const CONTROL =
  'a[href],button,input,select,textarea,label,summary,[contenteditable],[tabindex]:not([tabindex="-1"]),[aria-haspopup],[onclick],' +
  ["button", "combobox", "listbox", "option", "menuitem", "checkbox", "radio", "switch", "tab", "link", "textbox", "searchbox"].map((r) => `[role="${r}"]`).join(",");

const inWidget = (el: HTMLElement, t: Element) => adapterFor(el).root(el).contains(t);

/** In the widget, in what it names, or in a list of its own on show. */
const isMine = (run: ChoiceRun, el: HTMLElement, t: Element) =>
  inWidget(el, t) || namedIds(el).some((id) => elementsById(run.doc, id).some((n) => n.contains(t))) || openLists(run.doc).some((l) => isOwn(run, el, l) && l.els.some((e) => e.contains(t)));

/**
 * A control other than the widget at work or its lists: whatever opens its list (on focus, a page
 * script), that list may come at any time and pass for another's. A list itself opens nothing. (Our
 * own UI is in closed shadow roots: the focus there is on a host, which is no control.)
 */
const isElsewhere = (run: ChoiceRun, t: Element) =>
  t.nodeType === 1 && t.closest(CONTROL) !== null && !t.closest(LISTBOX) && !openLists(run.doc).some((l) => l.els.some((e) => e.contains(t))) && !(run.work && isMine(run, run.work.el, t));

/** A list that appears may be `el`'s, never another's: while it has the focus, and for a list's time after it lost it. */
const suspect = (run: ChoiceRun, el: Element) => run.focusedAway.set(el, run.doc.activeElement === el ? Infinity : Date.now());

/** When `c` lost the focus. One that had it and has it no more, though no focusout said so (it was removed), lost it now. */
function leftAt(run: ChoiceRun, c: Element): number {
  const left = run.focusedAway.get(c) ?? -Infinity;
  if (left !== Infinity || (c.isConnected && run.doc.activeElement === c)) return left;
  run.focusedAway.set(c, Date.now());
  return Date.now();
}

/**
 * The controls other than the widget at work that may own a list that appeared since that work
 * began: they have the focus, or had it less than a list's time before.
 */
function focusedElsewhere(run: ChoiceRun, work: Work): Element[] {
  const found: Element[] = [];
  for (const c of [...run.focusedAway.keys()]) {
    if (leftAt(run, c) + run.t.listMs <= work.began) run.focusedAway.delete(c); // out of reach of any list to come
    else if (c !== work.el && !inWidget(work.el, c)) found.push(c);
  }
  return found;
}

/**
 * Before a widget opens: a control this run knows (`ours`) may still show a list of its own. It is
 * given no focus to open one with, and what it shows meanwhile is closed through it, until a list's
 * time after it lost the focus. Then a list that appears can't be its. One that keeps taking the
 * focus back is waited for no longer than twice that, and stays in doubt.
 */
async function waitOut(run: ChoiceRun, work: Work): Promise<void> {
  const { el } = work;
  const pending = () => [...run.focusedAway.keys()].filter((c) => run.ours.has(c) && c !== el && !inWidget(el, c) && leftAt(run, c) + run.t.listMs > Date.now()) as HTMLElement[];
  if (!pending().length) return;
  const end = Date.now() + run.t.listMs * 2;
  const tried = new Set<Element>();
  for (let p = pending(); p.length && !work.tookOver && Date.now() < end; p = pending()) {
    for (const c of p) if (run.doc.activeElement === c) c.blur();
    const shown = popups(run).filter((l) => !l.els.some((e) => tried.has(e)));
    shown.forEach((l) => l.els.forEach((e) => tried.add(e)));
    if (shown.length) await closeLists(run, p[0], { el: p[0] });
    else await sleep(POLL_MS);
  }
  // What came before it opens isn't its own list, whoever's it was.
  work.began = Date.now();
}

/** The control the Fill is giving the focus to, to write in it: not a move the run watches for. */
let focusing: Element | null = null;

/**
 * Give the focus to a field the Fill writes. A text box may then show suggestions of what was
 * written, anywhere and named by nothing: they are its, never another widget's.
 */
export function focusToWrite(el: HTMLElement): void {
  focusing = el;
  try {
    el.focus?.();
  } finally {
    focusing = null;
  }
  if (!el.matches(TEXT_CONTROL)) return;
  for (const run of live) if (run.doc === el.ownerDocument) (run.ours.add(el), suspect(run, el));
}

/**
 * Watches for the candidate using the page while a Fill runs: an unnamed list that appears then may
 * be theirs. A touch counts only when it is real input, and a focus move only when the focus really
 * moved. A move that isn't the Fill's own, by anyone, onto any control other than the widget at work
 * makes a list that appears that control's (`suspect`); it stops the read only when it isn't just
 * back to a widget this run opened (many take it back on closing). A page script can stop a read,
 * never steer one. Returns a function that ends the watch.
 */
function watchCandidate(run: ChoiceRun, isUserEvent: (e: Event) => boolean): () => void {
  const { doc } = run;
  let touchedAt = -Infinity;
  const handler = (e: Event) => {
    const focus = e.type === "focusin";
    const t = e.target as Element;
    if (focus ? doc.activeElement !== t || t === focusing : !isUserEvent(e)) return;
    const element = t.nodeType === 1;
    if (element && t.closest(OWN_UI)) return;
    const { work } = run;
    if (!focus) touchedAt = Date.now();
    if (!focus && element) run.touched.set(t, ++run.touchCount);
    const own = element && work !== null && isMine(run, work.el, t);
    // Once its list was taken, a move onto it may open another: as for any other control.
    if (own && focus && work.took) suspect(run, work.el);
    if (own && (focus || !work.choosing)) return;
    if (own) work.inOwn = true;
    if (focus && isElsewhere(run, t)) suspect(run, t);
    const unasked = focus && Date.now() - touchedAt > JUST_BEFORE_MS;
    const others = element ? findComboboxes(doc).filter((c) => c !== work?.el && inWidget(c, t)) : [];
    const handedBack = others.filter((c) => unasked && run.opened.has(c));
    const control = own || others.length > handedBack.length || (!focus && element && t.closest(CONTROL) !== null);
    if (control && work) work.tookOver = true;
    if (control && !focus) run.touches++;
    // A key pressed on the background scrolls or switches windows; a click there may hit a home-made control.
    if (!focus && (control || e.type !== "keydown")) doubt(run, null);
  };
  // A control in doubt that loses the focus: its list may still come, for a while.
  const left = (e: Event) => run.focusedAway.get(e.target as Element) === Infinity && run.focusedAway.set(e.target as Element, Date.now());
  // Removed with the focus, it loses it then, though no focusout says so.
  const removed = new (doc.defaultView ?? globalThis).MutationObserver(() => [...run.focusedAway.keys()].forEach((c) => leftAt(run, c)));
  const types = ["pointerdown", "mousedown", "keydown", "focusin"];
  types.forEach((type) => doc.addEventListener(type, handler, true));
  doc.addEventListener("focusout", left, true);
  removed.observe(doc, { childList: true, subtree: true });
  return () => {
    types.forEach((type) => doc.removeEventListener(type, handler, true));
    doc.removeEventListener("focusout", left, true);
    removed.disconnect();
  };
}

// Reading

export const STAYED_OPEN = "another list stayed open";
const MORE_THAN_ONE = "more than one list opened";
const stopped = (reason: string): OptionList => ({ options: [], completeness: "unknown", reason });

const LOADING = /^(loading|searching|chargement|recherche en cours|wird geladen|laden|cargando|caricamento|carregando|bezig met laden)\b.*$/i;

/** A row that says further rows are being fetched, or offers to fetch them. */
const isMoreRow = (label: string) => LOADING.test(label) && /(…|\.\.\.)$/.test(label);

/** What the lists offer, or null when that is nothing; `loading` while a row says there may be more to come. */
function offered(lists: List[]): { options: FieldOption[] | null; rows: HTMLElement[]; loading: boolean } {
  const els = lists.flatMap((l) => l.els);
  if (els.some((e) => e.getAttribute("aria-busy") === "true")) return { options: null, rows: [], loading: true };
  const all = rowsOf(els);
  const label = (o: HTMLElement) => cleanText(o.textContent);
  const rows = all.filter((o) => !isDisabledOption(o) && label(o) && !isPlaceholderOption(label(o)) && !isMoreRow(label(o)));
  const loading = all.some((o) => LOADING.test(label(o)));
  // "Loading bay" among others can be an answer; on its own, text like that says the list isn't there yet.
  if (!rows.length || (rows.length === 1 && LOADING.test(label(rows[0])))) return { options: null, rows: [], loading };
  // No deduplication: two options that look the same are two candidates.
  return { options: rows.map((o) => ({ value: label(o), label: label(o) })), rows, loading };
}

/** True when the list holds more than it shows: rows drawn on scrolling, or further pages. */
function hasMore(list: List): boolean {
  const all = rowsOf(list.els);
  const sizes = all.map((o) => Number(o.getAttribute("aria-setsize") ?? 0));
  if (all.some((o) => LOADING.test(cleanText(o.textContent)))) return true;
  if (sizes.some((n) => n < 0 || n > all.length)) return true;
  if (list.els.some((e) => e.closest('[class*="ReactVirtualized"]') || e.matches('[class*="virtual" i]') || e.querySelector('[class*="virtual" i],[class*="load-more" i]'))) return true;
  const placed = (n: HTMLElement | null) => n?.style.position === "absolute" && (n.style.top !== "" || n.style.transform !== "");
  // The list itself may be placed too (Popper, Floating UI): that says nothing about its rows.
  const wrapper = (o: HTMLElement) => (o.parentElement && !list.els.includes(o.parentElement) && !o.parentElement.matches(LISTBOX) ? o.parentElement : null);
  return all.some((o) => placed(o) || placed(wrapper(o)));
}

function completenessOf(adapter: Adapter, list: List): Completeness {
  // Virtualized, paged, or served a page at a time from a server.
  if (adapter.more) return adapter.more(list.els) || hasMore(list) ? "partial" : "complete";
  if (adapter.family === "workday-search" || adapter.family === "native") return "partial";
  return hasMore(list) ? "partial" : "complete";
}

/** What a widget's own list offers, unchanged for a while. `rows` are the elements, one per option. */
export interface Offer {
  list: List;
  options: FieldOption[];
  rows: HTMLElement[];
  completeness: Completeness;
}

/** How waiting for a list ended. `lists`: its own lists seen on the way. */
export interface Wait {
  offer?: Offer;
  reason?: string;
  lists: List[];
  /** It was refused only for controls this run knows (`ours`): once their time is over, its own list may still be proven. */
  ours?: boolean;
}

export interface WaitOptions {
  /** Keep waiting, until the end, for a list that is better than this one. */
  enough?: (offer: Offer) => boolean;
  /** Stop waiting: nothing more will come. */
  over?: () => boolean;
}

/** Every list there now, on show or not: none of them was opened by what comes next. */
export const listsNow = (doc: Document) => new Set<Element>(listsIn(doc, isVisible).flatMap((l) => l.els));

/** Wait for a widget's own list to stop changing. */
export async function awaitList(run: ChoiceRun, work: Work, adapter: Adapter, before: Set<Element>, end: number, o: WaitOptions = {}): Promise<Wait> {
  const { t } = run;
  const { el } = work;
  let seen = "";
  let since = 0;
  let lists: List[] = [];
  while (!work.tookOver) {
    const late = Date.now() >= end;
    // A widget that names a list gets the whole wait to show that one.
    const own = ownLists(run, el, before, !ownIds(el).length || late);
    const { options, rows, loading } = offered(own.lists);
    if (own.lists.length) lists = own.lists;
    // Its list was seen where it alone points: a late one will be drawn there too, and pass for no other's.
    if (own.lists.length && !own.appeared && own.lists.every((l) => inNamed(el, l))) work.named = true;
    const now = options ? JSON.stringify([own.lists.map((l) => l.els.length), options.map((x) => x.label)]) : "";
    if (now !== seen) [seen, since] = [now, Date.now()];
    else if (options && (!loading || late) && Date.now() - since >= t.stableMs) {
      if (own.lists.length > 1) return { reason: "more than one list opened", lists };
      // The focus is on another control: a list may be that one's, now or once the focus has gone.
      const focused = run.doc.activeElement;
      if (focused && isElsewhere(run, focused)) suspect(run, focused);
      // Any click since the Fill began may have opened it, a list another widget still owes, or the control with the focus.
      if (own.appeared && run.unnamedTimedOut && run.doubtOf !== el) return { reason: "can't tell which list is its own", lists };
      const elsewhere = focusedElsewhere(run, work);
      if (own.appeared && elsewhere.length) {
        work.refused = own.lists;
        return { reason: "can't tell which list is its own", lists, ours: elsewhere.every((c) => run.ours.has(c)) };
      }
      const offer = { list: own.lists[0], options, rows, completeness: completenessOf(adapter, own.lists[0]) };
      if (late || !o.enough || o.enough(offer)) {
        // Its own list came: whatever it opened on a focus move has come.
        for (const c of run.focusedAway.keys()) if (c === el || inWidget(el, c)) run.focusedAway.delete(c);
        work.took = true;
        run.ours.add(el);
        return { offer, lists };
      }
    }
    // A list that came just before the end still gets its time to settle.
    if ((late && (!options || Date.now() >= end + t.stableMs * 2)) || o.over?.()) break;
    // Looked at again no later than when it will have been unchanged long enough: not a poll after.
    const due = since + t.stableMs - Date.now();
    await sleep(Math.min(POLL_MS, t.stableMs, due > 0 ? due : Infinity));
  }
  return { lists };
}

/** Close what is open before this widget is opened; why it can't be, when it can't. */
export async function settleFor(run: ChoiceRun, work: Work, takenOver: string): Promise<string | null> {
  const { el } = work;
  // Nothing is closed on the candidate for the sake of choosing.
  if (work.choosing && theirsOpen(run)) return STAYED_OPEN;
  await waitOut(run, work);
  // A list that can't be closed before opening could be mistaken for this widget's, unless it is its own.
  if (popups(run).length) await closeLists(run, el, null);
  await closeResults(run);
  if (popups(run).some((l) => !isOwn(run, el, l))) return STAYED_OPEN;
  return work.tookOver ? takenOver : null;
}

/** Close what is open and open this widget; the lists there before, or why it can't be opened. */
export async function openOwn(run: ChoiceRun, work: Work, adapter: Adapter, takenOver: string): Promise<Set<Element> | string> {
  const { el } = work;
  const open = await settleFor(run, work, takenOver);
  if (open) return open;
  const before = listsNow(run.doc);
  if (!ownLists(run, el, before, false).lists.length) {
    run.opened.add(el);
    work.asked = true;
    adapter.open(el);
  }
  return before;
}

/**
 * Open a widget and wait for its own list until `end()`. Refused only for controls this run knows, it
 * is left and opened once more after their time: its list is then no other's.
 */
export async function openAndWait(run: ChoiceRun, work: Work, adapter: Adapter, takenOver: string, end: () => number, held = ""): Promise<{ before: Set<Element>; wait: Wait } | string> {
  for (let again = true; ; again = false) {
    const before = await openOwn(run, work, adapter, takenOver);
    if (typeof before === "string") return before;
    const wait = await awaitList(run, work, adapter, before, end());
    if (!again || !wait.ours) return { before, wait };
    work.refused = null;
    await leave(run, adapter, { el: work.el, lists: wait.lists }, held);
  }
}

/** A widget's list never came: it may still come (Escape doesn't stop one being fetched), so close it when it does. */
export async function awaitLate(run: ChoiceRun, el: HTMLElement): Promise<void> {
  if (!(await until(() => popups(run).length > 0, run.t.settleMs))) return;
  await closeLists(run, el, { el });
}

/**
 * The end of a Fill: close the lists it opened, also one that comes late, what a box it wrote shows, and
 * results of its typing. Nothing while the candidate has a list open: ours are left open then.
 */
export async function settle(run: ChoiceRun): Promise<void> {
  const last = run.timedOut ?? [...run.opened].at(-1) ?? [...run.ours].at(-1);
  if (run.timedOut) await until(() => popups(run).length > 0 || lateResults(run).length > 0, run.t.settleMs);
  if (theirsOpen(run)) return;
  if (last && popups(run).length) await closeLists(run, last as HTMLElement, null);
  // A results list is no popup: what a box this run typed in still shows is closed apart.
  await closeResults(run);
}

/** True when the list is inside an element that only this widget names. An element that merely exists proves nothing. */
const inNamed = (el: HTMLElement, list: List) => {
  const named = ownIds(el).flatMap((id) => elementsById(el.ownerDocument, id));
  return list.els.every((e) => named.some((n) => n.contains(e)));
};

/** The longest a read can take: settling, waiting, leaving, then waiting for a late list and closing it. */
const longestRead = (t: ChoiceTimings) => t.listMs + t.stableMs * 2 + t.settleMs * 5 + POLL_MS * 10;

/** Open a dropdown, read its own list, close it again. */
export async function readOptions(run: ChoiceRun, el: HTMLElement): Promise<OptionList> {
  const backed = backedOptions(el);
  if (backed) return { options: backed, completeness: "complete" };
  const adapter = adapterFor(el);
  // A search prompt's list is never complete, so nothing read from it could be used.
  if (adapter.family === "workday-search") return { options: [], completeness: "partial" };
  // Text already there filters the list, and opening it could cost the candidate that text.
  if (adapter.searchable && (el as HTMLInputElement).value) return { options: [], completeness: "unknown" };
  if (run.t.probeBudgetMs - run.spentMs < longestRead(run.t)) return stopped("no time left to read it");
  const t0 = Date.now();
  const work = startWork(run, el);
  let ok = false;
  try {
    const result = await read(run, work, adapter);
    ok = !result.reason;
    return result;
  } finally {
    endWork(run, work, ok);
    run.spentMs += Date.now() - t0;
  }
}

async function read(run: ChoiceRun, work: Work, adapter: Adapter): Promise<OptionList> {
  const { el } = work;
  const opened = await openAndWait(run, work, adapter, MORE_THAN_ONE, () => Date.now() + run.t.listMs);
  if (typeof opened === "string") return stopped(opened);
  const { offer, reason, lists } = opened.wait;
  await leave(run, adapter, { el, lists });
  if (reason) return stopped(reason);
  if (offer) return { options: offer.options, completeness: offer.completeness };

  await awaitLate(run, el);
  return stopped(work.tookOver ? MORE_THAN_ONE : "its list didn't open");
}

export { choose, type ChoiceResult, type ChooseOptions } from "./choose.ts";
