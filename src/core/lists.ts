/**
 * Lists on a page: which are on show, whose they are, and how to close them. A list that can't be
 * proven to belong to a widget is never treated as its own.
 */
import { isSeeThrough, isVisible } from "./fields.ts";
import { adapterFor, cleanText, elementsById, findComboboxes, fire, isPill, namedIds, OPTION, TYPEAHEAD_LIST } from "./widgets.ts";

export interface ChoiceTimings {
  /** Longest wait for a widget's own list. */
  listMs: number;
  /** A list is read once it has been unchanged this long. */
  stableMs: number;
  /** A choice counts once it has been kept this long after blur. */
  keepMs: number;
  /** Longest time spent closing open lists, or waiting for a late one. */
  settleMs: number;
  /** Longest time spent reading options in one Fill. */
  probeBudgetMs: number;
  /** Longest time spent choosing in one field (CHOOSE_MS). */
  chooseMs?: number;
}
export const TIMINGS: ChoiceTimings = { listMs: 4000, stableMs: 150, keepMs: 300, settleMs: 2000, probeBudgetMs: 45000 };
export const CHOOSE_MS = 10_000;

/** The widget being read, or chosen in. */
export interface Work {
  el: HTMLElement;
  /** Choosing: the candidate's touches in the widget itself count too, since it may hold their answer next. */
  choosing: boolean;
  /** The candidate touched another control, or this widget while choosing. */
  tookOver: boolean;
  /** They touched this widget, or its list. */
  inOwn: boolean;
  /** It was asked for a list: opened, or typed in. */
  asked: boolean;
  /** When work on it began: a list that merely appears came after that. */
  began: number;
  /** The lists it refused only because another control had the focus, or had it lately. */
  refused: List[] | null;
  /** Its own list was taken: a focus move onto it from now on may open another, later. */
  took: boolean;
  /** Its list was seen inside an element this widget alone names: a late one can't pass for another's. */
  named: boolean;
  /** Something asked of it was never answered. */
  pending: boolean;
  /** The last thing asked of it was answered, in its own list: nothing more will come. */
  final: boolean;
}

/** One Fill's dealings with dropdowns. */
export interface ChoiceRun {
  doc: Document;
  t: Required<ChoiceTimings>;
  /** A list may still come that no widget names (endWork), or the candidate touched the page: unnamed lists prove nothing any more. */
  unnamedTimedOut: boolean;
  /** The one widget whose list may still come, when it is the only one: for itself, that list is no other's. */
  doubtOf: HTMLElement | null;
  /** Time spent reading options so far. */
  spentMs: number;
  /** Lists there before the Fill, wherever they were scrolled to: part of the page, not opened by a widget. */
  visibleBefore: Set<Element>;
  /** Every list box there before the Fill, with options or without. */
  listboxesBefore: Set<Element>;
  /** Those of the lists that their style kept out of sight, as closed menus are. */
  closedBefore: Set<Element>;
  /** Those of them placed off the page. */
  offPageBefore: Set<Element>;
  /** Widgets this run has opened. */
  opened: Set<HTMLElement>;
  /** The widget at work. */
  work: Work | null;
  /** Labels this run clicked, by widget: what a widget then lists as its value is no list of options. */
  picked: Map<HTMLElement, Set<string>>;
  /** Lists this run took options from, and where they were: one drawn again there is still a menu. */
  optionLists: WeakSet<Element>;
  optionPlaces: Array<{ parent: Element | null; around: Element | null; look: string }>;
  /** What the candidate touched during the Fill, and the number of touches so far when they last did. */
  touched: Map<Element, number>;
  touchCount: number;
  /** How often they used a control: after the first, a list on show may be theirs. */
  touches: number;
  /** The last widget whose list never came: it may still come. */
  timedOut: HTMLElement | null;
  /**
   * Controls the focus was moved to, or was seen on, while not at work, and when they lost it
   * (Infinity while they have it): a list that appears may be theirs, until their own list is proven or
   * they have been without the focus for a widget's list time.
   */
  focusedAway: Map<Element, number>;
  /**
   * Controls this run knows a list of theirs may come from: a widget whose own list it took, a text box it
   * wrote. Such a list is closed through them and waited out before another widget opens, not a reason to refuse it.
   */
  ours: Set<Element>;
  /** Text boxes with a results list that this run typed in, and the rows they showed before: results of that typing may come late. */
  typedIn: Map<HTMLElement, Map<HTMLElement, string | null>>;
  /** Stop watching the candidate: the Fill is over. */
  end(): void;
}

/** An open list. Elements repeating the same id are one list. */
export interface List {
  els: HTMLElement[];
}

export const POLL_MS = 50;
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function until(done: () => boolean, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (!done()) {
    if (Date.now() >= end) return false;
    await sleep(Math.min(POLL_MS, ms));
  }
  return true;
}

// Lists and who they belong to

const boxOf = (el: Element): DOMRect | undefined => el.getClientRects()[0];
/** Without layout (jsdom) no element has a box, so sizes say nothing. */
const hasLayout = (doc: Document) => boxOf(doc.documentElement) !== undefined;

const COLLAPSED = 4;
const moved = (st: CSSStyleDeclaration) => Boolean(st.transform) && st.transform !== "none";

/** True when the style of the element, or of anything around it, hides its contents: transparent, clipped, or no room for them. */
export function isStyledAway(el: HTMLElement): boolean {
  const win = el.ownerDocument.defaultView!;
  const { body, documentElement } = el.ownerDocument;
  const layout = hasLayout(el.ownerDocument);
  // A positioned element is clipped by nothing below the box it is placed in.
  let escapes: "" | "absolute" | "fixed" = "";
  for (let n: HTMLElement | null = el; n; n = n.parentElement) {
    if (isSeeThrough(n)) return true;
    const st = win.getComputedStyle(n);
    if (moved(st) || (escapes === "absolute" && st.position && st.position !== "static")) escapes = "";
    if (layout && !escapes && n !== body && n !== documentElement && /hidden|clip|auto|scroll/.test(st.overflow)) {
      const box = boxOf(n);
      if (box && (box.width < COLLAPSED || box.height < COLLAPSED)) return true;
    }
    if (st.position === "fixed" || (st.position === "absolute" && !escapes)) escapes = st.position;
  }
  return false;
}

/** Placed off the page. Scrolled away is not off the page: the scrolling is added back. */
export function isOffPage(el: HTMLElement): boolean {
  const box = hasLayout(el.ownerDocument) ? boxOf(el) : undefined;
  if (!box) return false;
  const win = el.ownerDocument.defaultView!;
  let [x, y] = [win.scrollX, win.scrollY];
  for (let n = el.parentElement; n && n !== el.ownerDocument.documentElement; n = n.parentElement) [x, y] = [x + n.scrollLeft, y + n.scrollTop];
  return box.right + x <= 0 || box.bottom + y <= 0;
}

const isOpen = (el: HTMLElement) => isVisible(el) && !isStyledAway(el) && !isOffPage(el);

/** A row that isn't hidden by itself or by anything up to the list (whose own ancestors are checked once). */
function shownIn(row: HTMLElement, list: HTMLElement): boolean {
  const win = row.ownerDocument.defaultView!;
  for (let n: HTMLElement | null = row; n && n !== list; n = n.parentElement) {
    const st = win.getComputedStyle(n);
    if (n.hidden || st.display === "none" || st.visibility === "hidden") return false;
  }
  return true;
}

/** Drawn with some size. A row with display:contents has no box of its own, its contents do. */
function takesRoom(el: Element): boolean {
  if (!hasLayout(el.ownerDocument)) return true;
  const box = boxOf(el);
  if (box) return box.width > 0 && box.height > 0;
  if (el.ownerDocument.defaultView!.getComputedStyle(el).display !== "contents") return false;
  return el.children.length ? Array.from(el.children).some(takesRoom) : cleanText(el.textContent) !== "";
}

/** Visible options of a list, in order (a row may hold a second option element for its text). */
export function rows(els: HTMLElement[], counts: (el: HTMLElement) => boolean = isOpen): HTMLElement[] {
  return els
    .filter(counts)
    .flatMap((el) => Array.from(el.querySelectorAll<HTMLElement>(OPTION)).filter((o) => !isPill(o) && !o.parentElement?.closest(OPTION) && shownIn(o, el) && (counts === isVisible || takesRoom(o))));
}

/** What a search shows when it found nothing. */
export const NOTHING_FOUND = '[data-automation-id="promptNoItems"],.select2-results__message,[class*="menu-notice"]:not([class*="loading"]),[class*="no-options"],[class*="no-results"]';

export const LISTBOX = '[role="listbox"]';

/** The element listing an option: its outermost listbox, else the list it sits in. */
function listOf(option: Element): HTMLElement | null {
  let box = option.parentElement?.closest<HTMLElement>(LISTBOX) ?? null;
  for (let up = box; up; up = up.parentElement?.closest<HTMLElement>(LISTBOX) ?? null) box = up;
  return box ?? option.parentElement?.closest<HTMLElement>("ul,ol") ?? option.parentElement;
}

/** Every list on the page that `counts`. */
export function listsIn(doc: Document, counts: (el: HTMLElement) => boolean): List[] {
  const boxes = new Set<HTMLElement>();
  for (const o of doc.querySelectorAll(OPTION)) {
    const box = isPill(o) ? null : listOf(o);
    if (box) boxes.add(box);
  }
  const lists = new Map<string | Element, List>();
  for (const box of boxes) {
    if (!rows([box], counts).length) continue;
    const key = box.id || box;
    const list = lists.get(key);
    if (list) list.els.push(box);
    else lists.set(key, { els: [box] });
  }
  return [...lists.values()];
}

/** Every list on show, whoever opened it. Only what is visible counts, whatever aria-expanded says. */
export const openLists = (doc: Document) => listsIn(doc, isOpen);

const within = (a: Element, b: Element) => a.contains(b) || b.contains(a);
const sameWidget = (a: HTMLElement, b: HTMLElement) => a === b || adapterFor(a).root(a).contains(b) || adapterFor(b).root(b).contains(a);

/** True when another widget gives its list this id too: then the id proves nothing. */
const isShared = (el: HTMLElement, id: string) => findComboboxes(el.ownerDocument).some((c) => namedIds(c).includes(id) && !sameWidget(c, el));
/** The ids only this widget gives its list. */
export const ownIds = (el: HTMLElement) => namedIds(el).filter((id) => !isShared(el, id));

const namers = (list: List, doc: Document) => findComboboxes(doc).filter((c) => namedIds(c).some((id) => elementsById(doc, id).some((n) => list.els.some((e) => within(n, e)))));

/** The widget (other than `except`) that alone names this list, or that holds it. */
function ownerOf(list: List, doc: Document, except?: HTMLElement): { el: HTMLElement; names: boolean } | null {
  const combos = findComboboxes(doc);
  const naming = namers(list, doc);
  if (naming.length && naming[0] !== except && naming.every((c) => sameWidget(c, naming[0]))) return { el: naming[0], names: true };
  const holding = combos.find((c) => c !== except && list.els.some((e) => adapterFor(c).root(c).contains(e)));
  return holding ? { el: holding, names: false } : null;
}

/** On show before the Fill (a list its style kept closed until now wasn't). */
const wasOnShow = (run: ChoiceRun, e: Element) => run.visibleBefore.has(e) && !run.closedBefore.has(e);

const loose = (s: string | null) => (s ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

const look = (e: Element | null) => (e ? `${e.tagName}.${e.className}` : "");

/** Remember a list options were taken from, and its place. */
export function noteOptionList(run: ChoiceRun, list: List): void {
  for (const e of list.els) {
    run.optionLists.add(e);
    run.optionPlaces.push({ parent: e.parentElement, around: e.parentElement?.parentElement ?? null, look: look(e) + look(e.parentElement) });
  }
}

/** A list options were taken from, or the same menu drawn again. */
export function isMenu(run: ChoiceRun, list: List): boolean {
  const again = (e: HTMLElement) => run.optionPlaces.some((p) => e.parentElement === p.parent || (e.parentElement?.parentElement === p.around && look(e) + look(e.parentElement) === p.look));
  return list.els.some((e) => run.optionLists.has(e) || again(e));
}

/** A list of what a widget holds, drawn as options since this run chose them in it. */
export function isChosenList(run: ChoiceRun, list: List, widget?: HTMLElement): boolean {
  if (isMenu(run, list)) return false;
  for (const [el, labels] of run.picked) {
    const holds = widget ? widget === el : el.isConnected && list.els.every((e) => adapterFor(el).root(el).contains(e));
    const known = new Set([...labels].map(loose));
    if (holds && rows(list.els).every((r) => known.has(loose(r.textContent)))) return true;
  }
  return false;
}

/** Lists a widget could be showing: those it names, else those inside it, else those that just appeared. */
export function ownLists(run: ChoiceRun, el: HTMLElement, before: Set<Element>, appearedToo: boolean): { lists: List[]; appeared: boolean } {
  const { doc } = run;
  const named = ownIds(el)
    .map((id) => ({ els: elementsById(doc, id) }))
    .filter((l, _i, all) => rows(l.els).length && !all.some((o) => o !== l && o.els.some((e) => e !== l.els[0] && e.contains(l.els[0]))));
  if (named.length) return { lists: named, appeared: false };
  const open = openLists(doc).filter((l) => !isChosenList(run, l));
  const root = adapterFor(el).root(el);
  // A list on show in the widget before the Fill is its value, not its options.
  const inside = open.filter((l) => l.els.every((e) => root.contains(e) && !wasOnShow(run, e)) && !ownerOf(l, doc, el)?.names);
  if (inside.length) return { lists: inside, appeared: false };
  const appeared = appearedToo ? open.filter((l) => !l.els.some((e) => before.has(e) || run.visibleBefore.has(e)) && !ownerOf(l, doc, el)) : [];
  return { lists: appeared, appeared: true };
}

export const isOwn = (run: ChoiceRun, el: HTMLElement, list: List) => ownLists(run, el, new Set(), false).lists.some((l) => l.els.some((e) => list.els.some((x) => within(x, e))));

/**
 * Lists some widget has open: all but those that were on the page before the Fill. Of these, only
 * one a widget names, or one that a widget this run opened kept off the page, is a popup.
 */
export function optionPopups(run: ChoiceRun): List[] {
  return openLists(run.doc).filter((l) => {
    if (isChosenList(run, l)) return false;
    if (!l.els.every((e) => wasOnShow(run, e))) return true;
    if (namers(l, run.doc).length) return true;
    const owner = ownerOf(l, run.doc);
    return owner !== null && run.opened.has(owner.el) && l.els.every((e) => run.offPageBefore.has(e));
  });
}

/** Every popup, also one that only says it found nothing. */
export function popups(run: ChoiceRun): List[] {
  const empty = Array.from(run.doc.querySelectorAll<HTMLElement>(LISTBOX)).filter((e) => !run.listboxesBefore.has(e) && isOpen(e) && !rows([e]).length && Array.from(e.querySelectorAll<HTMLElement>(NOTHING_FOUND)).some(isVisible));
  return [...optionPopups(run), ...empty.map((e) => ({ els: [e] }))];
}

/** A list the candidate may have opened: its widget is one they touched, or, when nobody owns it, they used the page. */
export function isCandidates(run: ChoiceRun, list: List): boolean {
  const owner = ownerOf(list, run.doc)?.el;
  return owner ? [...run.touched.keys()].some((t) => adapterFor(owner).root(owner).contains(t)) : run.touches > 0;
}

// A text box with a results list

export const TEXT_CONTROL = 'input:not([type="hidden"],[type="checkbox"],[type="radio"],[type="button"],[type="submit"],[type="file"]),textarea';
const FOLLOWS = 4; // Node.DOCUMENT_POSITION_FOLLOWING

/** The results lists of this box: next to it, and not another box's, which would come between. */
function resultLists(el: HTMLElement): HTMLElement[] {
  const lists = Array.from(el.parentElement?.querySelectorAll<HTMLElement>(TYPEAHEAD_LIST) ?? []);
  const others = Array.from(el.parentElement?.querySelectorAll(TEXT_CONTROL) ?? []).filter((c) => c !== el);
  const comesAfter = (a: Node, b: Node) => Boolean(a.compareDocumentPosition(b) & FOLLOWS);
  const own = (list: HTMLElement) => !others.length || (comesAfter(el, list) && !others.some((c) => comesAfter(el, c) && comesAfter(c, list)));
  // One inside another is drawn once.
  return lists.filter((list) => own(list) && !lists.some((l) => l !== list && list.contains(l)));
}

/** The results on show. */
export function results(el: HTMLElement): HTMLElement[] {
  return resultLists(el).flatMap((list) => {
    const marked = Array.from(list.querySelectorAll<HTMLElement>('.pac-item,li,[role="option"]'));
    return (marked.length ? marked : (Array.from(list.children) as HTMLElement[])).filter((r) => cleanText(r.textContent) && isVisible(r));
  });
}

/** Rows on show now that weren't, as they are, in `there`: what came after. */
export const newResults = (el: HTMLElement, there: Map<HTMLElement, string | null>) => results(el).filter((r) => !there.has(r) || there.get(r) !== r.textContent);

/** Boxes this run typed in and left that show results of that typing, unless the candidate used the box since. */
export function lateResults(run: ChoiceRun): HTMLElement[] {
  return [...run.typedIn].flatMap(([el, there]) => (el.isConnected && run.work?.el !== el && ![...run.touched.keys()].some((t) => el.parentElement?.contains(t)) && newResults(el, there).length ? [el] : []));
}

/** The candidate has a list open: an Escape, even to a widget of ours, may close theirs too (a page-wide dismiss layer). */
export const theirsOpen = (run: ChoiceRun) => popups(run).some((l) => isCandidates(run, l));

/** Close the results lateResults finds: Escape to their box, then a click outside. Not while the candidate has a list open. */
export async function closeResults(run: ChoiceRun): Promise<void> {
  const boxes = lateResults(run);
  if (!boxes.length || theirsOpen(run)) return;
  boxes.forEach((el) => adapterFor(el).close(el));
  if ((await until(() => !lateResults(run).length, run.t.settleMs / 4)) || theirsOpen(run)) return;
  fire(outside(boxes[0]), "pointerdown", "mousedown", "pointerup", "mouseup", "click");
  await until(() => !lateResults(run).length, run.t.settleMs / 4);
}

// Closing

/** Somewhere that is outside the widget but still in the same form, so a dialog around it stays open. */
function outside(el: HTMLElement): HTMLElement {
  const form = el.closest<HTMLElement>("form");
  if (form) return form;
  const dialog = el.closest<HTMLElement>('dialog,[role="dialog"]');
  if (!dialog) return el.ownerDocument.body;
  const root = adapterFor(el).root(el);
  let node = root;
  while (node.parentElement && node.parentElement !== dialog) node = node.parentElement;
  return node;
}

/** The widget opened last, and the lists seen to be its own (undefined: any list nobody owns may be). */
export interface Opener {
  el: HTMLElement;
  lists?: List[];
}

export const same = (a: List, b: List) => a.els.some((e) => b.els.includes(e));

/** Close every popup: Escape, then a click outside, then the button that opened it. */
export async function closeLists(run: ChoiceRun, el: HTMLElement, opener: Opener | null): Promise<boolean> {
  const { doc } = run;
  const left = () => popups(run);
  const closed = () => !left().length;
  const step = run.t.settleMs / 4;
  const opened = (list: List) => ownerOf(list, doc)?.el ?? (opener && (!opener.lists || opener.lists.some((l) => same(l, list))) ? opener.el : null);
  // Escape only to a widget whose list is open, and once: with nothing open, many clear their value instead.
  const told = new Set<Element>();
  for (const list of left()) {
    const owner = opened(list);
    if (!owner || told.has(owner) || !left().some((l) => same(l, list))) continue;
    told.add(owner);
    adapterFor(owner).close(owner);
  }
  opener?.el.blur(); // enough for many widgets, though not for SuccessFactors
  // A list Escape closes is gone, or going, by then; the click outside closes the rest and changes nothing else.
  // Only the button, which can open a list again, waits for a whole step.
  if (await until(closed, Math.min(step, run.t.stableMs))) return true;
  fire(outside(el), "pointerdown", "mousedown", "pointerup", "mouseup", "click");
  if (await until(closed, step)) return true;
  // A list nobody owns may be the late one of a widget that timed out: its button gets one click.
  const late = opener ? null : run.timedOut;
  if (late) run.timedOut = null;
  const stuck = left();
  for (const owner of new Set(stuck.map((l) => opened(l) ?? late))) if (owner && !adapterFor(owner).searchable) fire(owner, "click");
  if (await until(closed, step)) return true;
  // It opened that widget's list instead: close it again.
  if (late && !adapterFor(late).searchable && left().some((l) => !stuck.some((s) => same(s, l)))) fire(late, "click");
  return until(closed, step);
}
