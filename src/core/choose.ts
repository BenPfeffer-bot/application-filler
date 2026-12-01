/**
 * Choosing in a dropdown: click the page's own option, then prove the page kept it. Typed text is
 * never a choice, so a query is never the full label, and what can't be proved is left blank.
 */
import { awaitLate, awaitList, endWork, leave, listsNow, openAndWait, settleFor, startWork, type Offer, type Wait } from "./choice.ts";
import { FIELD_ATTR, isVisible, SUGGEST_ATTR, type FieldOption } from "./fields.ts";
import { closeLists, isCandidates, isChosenList, isMenu, isOwn, LISTBOX, NOTHING_FOUND, newResults, noteOptionList, openLists, optionPopups, ownIds, POLL_MS, popups, results, rows, same, sleep, until, type ChoiceRun, type List, type Work } from "./lists.ts";
import { matchChoice, matchPlace, type ChoiceMatch, type MatchGrade } from "./match.ts";
import { adapterFor, backedOptions, chosenLabel, cleanText, committedChoices, elementsById, findComboboxes, fire, isPlaceholderOption, noteChosen, noteOffer, pressKey, typeText, type Adapter } from "./widgets.ts";

export type ChoiceResult = { ok: true; label: string; grade: MatchGrade } | { ok: false; reason: string };

export interface ChooseOptions {
  /** Only exact and synonym matches, whatever the list (knockout questions). */
  safeOnly?: boolean;
  /** Add to what the widget holds. */
  multiple?: boolean;
  /** When this field's time is up, if it isn't all for this one choice. */
  end?: number;
  /** Called just before the page is made to choose. */
  commit?: () => void;
}

const no = (reason: string): ChoiceResult => ({ ok: false, reason });
export const NO_MATCH = "no option matches";
export const TWO_MATCH = "two options match";
export const NOT_KEPT = "the page didn't keep the choice";
export const TOO_LONG = "its list is too long to choose from safely";
const NEVER_OPENED = "its list didn't open";
export const REPLACED = "the page replaced this field";
/** The candidate used a control, or this dropdown: whatever it shows next may be theirs. */
export const TOUCHED = "you used the page meanwhile";

/** Longest time a widget takes to show what was clicked. */
export const SHOW_MS = 1000;
/** Left of the field's time for proving a choice. */
const PROOF_MS = SHOW_MS + 500;
/** A Workday prompt may show its list when opened, or only once Enter is pressed. */
const PROMPT_OPEN_MS = 1500;
const ENTER_AFTER_MS = 700;
/** An answer of "nothing found" counts once it has stayed this long. */
const NOTHING_FOUND_MS = 700;
/** Least time to wait for the results of one search, and longest for a typeahead's. */
const SEARCH_MIN_MS = 2000;
const TYPEAHEAD_MS = 2500;
/** Shorter queries match too much. */
const MIN_QUERY = 2;

/**
 * Choose the first of `terms` (several wordings of one answer, the likeliest first) that the list
 * offers. The widget is left closed, and blank unless the choice is proved.
 */
export async function choose(run: ChoiceRun, el: HTMLElement, terms: string[], o: ChooseOptions = {}): Promise<ChoiceResult> {
  const wanted = [...new Set(terms.map((t) => t.trim()).filter(Boolean))];
  if (!wanted.length) return no(NO_MATCH);
  const adapter = adapterFor(el);
  if (!adapter.autoChoose) return no("this kind of list isn't supported yet");
  const box = adapter.searchable ? (el as HTMLInputElement).value : "";
  // The page's own blank row shown in the box ("No Selection") is no text of the candidate's.
  const held = isPlaceholderOption(cleanText(box)) ? "" : box;
  const task: Task = { run, el, adapter, terms: wanted, o, work: startWork(run, el, true), end: Math.min(o.end ?? Infinity, Date.now() + run.t.chooseMs) - PROOF_MS, held, box, typed: null, pointedAt: new Map() };
  let ok = false;
  try {
    if (Date.now() >= task.end) return no("no time left to choose from its list");
    const result = await (backedOptions(el) ? chooseBacked(task) : adapter.family === "typeahead" ? chooseResult(task) : chooseListed(task));
    ok = result.ok;
    return result;
  } finally {
    endWork(run, task.work, ok);
  }
}

interface Task {
  run: ChoiceRun;
  el: HTMLElement;
  adapter: Adapter;
  terms: string[];
  o: ChooseOptions;
  work: Work;
  /** When the option must have been found. */
  end: number;
  /** Text in its box from the start that may filter its list: the candidate's, never a placeholder. */
  held: string;
  /** All the text in its box from the start: what it is left holding when nothing is chosen. */
  box: string;
  /** What the engine typed. */
  typed: string | null;
  /** Labels each term came close to, in lists that aren't whole. */
  pointedAt: Map<string, Set<string>>;
}

interface Hit extends ChoiceMatch {
  row: HTMLElement;
}

// Matching

/** The option the terms stand for. Only a whole list gives its closest option; another that a term came close to is a second candidate. */
function pick(task: Task, offer: Offer, terms = task.terms): Hit | "none" | "ambiguous" {
  const whole = offer.completeness === "complete" && task.typed === null;
  for (const term of terms) {
    const m = matchChoice(offer.options, term, { safeOnly: task.o.safeOnly || !whole });
    if (m === "ambiguous") return m;
    if (m !== "none") {
      const elsewhere = [...task.pointedAt].some(([other, labels]) => other !== term && [...labels].some((l) => l !== m.option.label));
      return elsewhere ? "ambiguous" : { ...m, row: offer.rows[offer.options.indexOf(m.option)] };
    }
    const close = whole ? "none" : matchChoice(offer.options, term);
    if (typeof close !== "string") task.pointedAt.set(term, (task.pointedAt.get(term) ?? new Set()).add(close.option.label));
  }
  return "none";
}

// Lists

async function chooseListed(task: Task): Promise<ChoiceResult> {
  const { run, el, adapter, work, o, held, box } = task;
  const notes = notesNow(run);
  const prompt = adapter.family === "workday-search";
  const opened = await openAndWait(run, work, adapter, TOUCHED, () => Math.min(task.end, Date.now() + Math.min(run.t.listMs, prompt ? PROMPT_OPEN_MS : Infinity)), box);
  if (typeof opened === "string") return no(opened);
  const { before } = opened;
  let { wait } = opened;
  let hit: ReturnType<typeof pick> = "none";
  if (wait.offer) {
    work.final = true;
    // Text already there may filter the list.
    const offer: Offer = held ? { ...wait.offer, completeness: "unknown" } : wait.offer;
    if (!adapter.searchable && offer.completeness !== "complete") return giveUp(task, TOO_LONG, wait.lists);
    hit = pick(task, offer);
  }
  // A prompt may show nothing until Enter is pressed.
  else if (!prompt) work.pending = true;
  const whole = wait.offer?.completeness === "complete" && !held;
  if (hit === "none" && !wait.reason && adapter.searchable && !held && !whole && !work.tookOver) ({ hit, wait } = await search(task, before, notes, wait));
  if (wait.reason) return giveUp(task, wait.reason, wait.lists);
  if (work.tookOver) return giveUp(task, TOUCHED, wait.lists);
  if (hit === "ambiguous") return giveUp(task, TWO_MATCH, wait.lists);
  if (hit !== "none") return click(task, hit, { list: wait.offer!.list, before });

  const nothing = nothingFound(task, notes);
  // What a search shows first may not be all it finds; a Workday prompt's answer to Enter is.
  if (task.typed !== null) work.final = prompt && nothing && !work.pending;
  const unanswered = !wait.offer && !nothing;
  const result = await giveUp(task, unanswered ? NEVER_OPENED : task.pointedAt.size && !o.safeOnly ? TOO_LONG : NO_MATCH, wait.lists);
  if (unanswered && !work.tookOver) await awaitLate(run, el);
  return result;
}

/** The same rows, saying the same: nothing was drawn since. */
const unchanged = (a: Offer | undefined, b: Offer) => a !== undefined && a.rows.length === b.rows.length && a.rows.every((r, i) => r === b.rows[i] && a.options[i].label === b.options[i].label);

const withoutLast = (s: string) => s.slice(0, -1).trim();

/** What to type for the terms: never a whole one. Search boxes can miss on long phrasing, so then the first words. */
function queries(terms: string[]): Array<{ query: string; term: string }> {
  const whole = terms.map((term) => ({ query: withoutLast(term), term }));
  const firstWords = terms.filter((t) => /\s/.test(t)).map((term) => ({ query: withoutLast(term.split(/\s+/)[0]), term }));
  return [...whole, ...firstWords].filter((q, i, all) => q.query.length >= MIN_QUERY && all.findIndex((x) => x.query === q.query && x.term === q.term) === i);
}

const notesNow = (run: ChoiceRun) => Array.from(run.doc.querySelectorAll<HTMLElement>(NOTHING_FOUND)).filter(isVisible);

/** The widget says, in its own box or list, that it found nothing. Elsewhere on the page that says nothing of it. */
function nothingFound({ run, el, adapter }: Task, notesBefore: HTMLElement[]): boolean {
  const named = ownIds(el).flatMap((id) => elementsById(run.doc, id));
  const others = findComboboxes(run.doc).filter((c) => c !== el && !adapter.root(el).contains(c));
  return notesNow(run).some((n) => {
    if (notesBefore.includes(n)) return false;
    if (adapter.root(el).contains(n) || named.some((l) => l.contains(n))) return true;
    const list = n.closest(LISTBOX);
    return list !== null && !others.some((c) => adapterFor(c).root(c).contains(list) || (list.id && ownIds(c).includes(list.id)));
  });
}

/** Type to search, one query after the other, until an option matches. */
async function search(task: Task, before: Set<Element>, notes: HTMLElement[], opened: Wait): Promise<{ hit: ReturnType<typeof pick>; wait: Wait }> {
  const { run, adapter, work, end } = task;
  const { t } = run;
  const el = task.el as HTMLInputElement;
  const todo = queries(task.terms);
  let wait: Wait = opened;
  let seen = opened.offer;
  let hit: ReturnType<typeof pick> = "none";
  for (let next = todo.shift(); next && Date.now() < end && !work.tookOver; next = todo.shift()) {
    const { query, term } = next;
    task.typed = query;
    work.asked = true;
    work.final = false;
    typeText(el, query);
    // Workday prompts search only when Enter is pressed. Only press it when no option is showing,
    // so a widget that would pick its highlighted option on Enter never does.
    if (adapter.family === "workday-search" && !(await until(() => optionPopups(run).length > 0 || work.tookOver, ENTER_AFTER_MS))) pressKey(el, "Enter");
    const share = Math.max(SEARCH_MIN_MS, (end - Date.now()) / (todo.length + 1));
    let foundNothing = 0;
    const foundNone = () => {
      if (!nothingFound(task, notes)) foundNothing = 0;
      else foundNothing ||= Date.now();
      return foundNothing > 0 && Date.now() - foundNothing >= NOTHING_FOUND_MS;
    };
    wait = await awaitList(run, work, adapter, before, Math.min(end, Date.now() + Math.min(t.listMs, share)), { enough: (offer) => pick(task, offer, [term]) !== "none", over: foundNone });
    const answered = wait.offer ? !unchanged(seen, wait.offer) : nothingFound(task, notes);
    if (!answered) work.pending = true;
    seen = wait.offer ?? seen;
    if (wait.reason) break;
    if (!wait.offer) continue;
    hit = pick(task, wait.offer, [term]);
    if (hit === "none") continue;
    // The query happens to be the label itself: then it would show without being chosen.
    if (hit === "ambiguous" || !sameText(hit.option.label, query)) break;
    hit = "none";
    const shorter = withoutLast(query);
    if (shorter.length >= MIN_QUERY) todo.unshift({ query: shorter, term });
  }
  return { hit: wait.reason ? "none" : hit, wait };
}

const sameText = (a: string, b: string) => cleanText(a).toLowerCase() === cleanText(b).toLowerCase();

// Proving

/** The element standing for this widget now: itself, or the one the page put in its place. */
export function currentElement(el: HTMLElement): HTMLElement | null {
  if (el.isConnected) return el;
  const doc = el.ownerDocument;
  const name = el.getAttribute("name");
  const held = chosenLabel(el);
  const found = el.id ? elementsById(doc, el.id) : name ? Array.from(doc.querySelectorAll<HTMLElement>(`[name="${CSS.escape(name)}"]`)) : [];
  // On show, and the same kind of element: never a hidden mirror of it.
  if (found.length !== 1 || kindOf(found[0]) !== kindOf(el) || kindOf(found[0]) === "INPUT hidden" || !isVisible(found[0])) return null;
  const tags = [FIELD_ATTR, SUGGEST_ATTR].filter((attr) => el.hasAttribute(attr));
  // Another field's element, which only has the same id or name.
  if (tags.some((attr) => found[0].hasAttribute(attr) && found[0].getAttribute(attr) !== el.getAttribute(attr))) return null;
  for (const attr of tags) found[0].setAttribute(attr, el.getAttribute(attr)!);
  // Drawn again with the choice it was seen to hold: proven still.
  if (held && cleanText((found[0] as HTMLInputElement).value) === held) noteChosen(found[0], held);
  return found[0];
}

const kindOf = (e: HTMLElement) => (e.tagName === "INPUT" ? `INPUT ${(e as HTMLInputElement).type}` : e.tagName);

/** True once `shows` has been true without a break for `keepMs`, starting within SHOW_MS. */
export async function kept(shows: () => boolean, keepMs: number): Promise<boolean> {
  const latest = Date.now() + SHOW_MS;
  let since: number | null = null;
  for (;;) {
    const now = Date.now();
    if (shows()) {
      since ??= now;
      if (now - since >= keepMs) return true;
    } else {
      since = null;
      if (now >= latest) return false;
    }
    if (now >= latest + keepMs) return false;
    // Looked at again no later than when it will have been kept long enough.
    const due = since === null ? 0 : since + keepMs - now;
    await sleep(Math.min(POLL_MS, keepMs, due > 0 ? due : Infinity));
  }
}

/** Click the option found, then wait for the page to show it and keep it without the focus. */
async function click(task: Task, hit: Hit, from: { list?: List; before: Set<Element> }): Promise<ChoiceResult> {
  const { run, el, adapter, work, o } = task;
  const { label } = hit.option;
  const lists = from.list ? [from.list] : [];
  const held = committedChoices(el);
  const done: ChoiceResult = { ok: true, label, grade: hit.grade };
  if (holds(el, label, held, o.multiple)) {
    await leave(run, adapter, { el, lists }, task.box);
    return done;
  }
  // A text box showing the label before the click can't prove it took it.
  if (provedByText(el) && sameText((el as HTMLInputElement).value, label)) return giveUp(task, NOT_KEPT, lists);

  if (from.list) noteOptionList(run, from.list);
  // The whole list, unfiltered: whether it offers a way back to blank (undo).
  if (from.list && task.typed === null) noteOffer(el, rows(from.list.els));
  work.final = false;
  o.commit?.();
  run.picked.set(el, (run.picked.get(el) ?? new Set()).add(label));
  fire(hit.row, "pointerdown", "mousedown", "pointerup", "mouseup", "click");

  const shows = () => {
    const now = currentElement(el);
    if (!now || !(adapter.family === "typeahead" || findComboboxes(run.doc).includes(now))) return false;
    if (provedByText(now) && cleanText((now as HTMLInputElement).value) === label) noteChosen(now, label);
    return holds(now, label, held, o.multiple);
  };
  if (await until(shows, SHOW_MS)) {
    const now = currentElement(el)!;
    if (task.typed !== null && (now as HTMLInputElement).value === task.typed) {
      typeText(now as HTMLInputElement, task.held);
      work.pending = true; // clearing it is asking once more
    }
    // Chips drawn as options, outside the widget: its value, not a list it has open.
    for (const l of openLists(run.doc)) if (isChosenList(run, l, el) && l.els.every((e) => !from.before.has(e))) l.els.forEach((e) => run.visibleBefore.add(e));
    await closeOwn(task, now, lists);
    const focused = run.doc.activeElement as HTMLElement | null;
    if (!work.inOwn) (focused && adapterFor(now).root(now).contains(focused) ? focused : now).blur();
    await closeOwn(task, now, lists);
    if (await kept(shows, run.t.keepMs)) return done;
  }
  run.picked.get(el)!.delete(label);
  const now = currentElement(el);
  if (now) noteChosen(now, held[0] ?? "");
  if (now === el) return giveUp(task, NOT_KEPT, lists);
  await closeOwn(task, now ?? el, lists);
  if (task.typed && (now as HTMLInputElement | null)?.value === task.typed) typeText(now as HTMLInputElement, "");
  return no(REPLACED);
}

/** Widgets whose box shows a choice and typed text alike. */
const provedByText = (el: HTMLElement) => el.tagName === "INPUT" && ["aria", "typeahead"].includes(adapterFor(el).family);

/** True when the widget holds this choice, and displays it: alone, or added to the ones it had. */
function holds(el: HTMLElement, label: string, earlier: string[], multiple = false): boolean {
  const chosen = committedChoices(el);
  const displays = adapterFor(el).visible?.(el) ?? chosen;
  if (!chosen.includes(label) || displays.length !== chosen.length || !chosen.every((c) => displays.includes(c))) return false;
  return multiple ? earlier.every((e) => chosen.includes(e)) : chosen.length === 1;
}

const isMine = (run: ChoiceRun, el: HTMLElement, lists: List[], l: List) => isOwn(run, el, l) || lists.some((x) => same(x, l));

/** The candidate is using the page: they took over, or have a list open. */
const inUse = ({ run, work }: Task, el: HTMLElement, lists: List[]) => work.tookOver || popups(run).some((l) => !isMine(run, el, lists, l) && isCandidates(run, l));

/** Close this widget's lists, and any other unless the candidate is using the page. */
async function closeOwn(task: Task, el: HTMLElement, lists: List[]): Promise<void> {
  const { run, adapter, work } = task;
  if (work.inOwn || !popups(run).length) return;
  // A menu drawn again after the choice is the one chosen from.
  if (!inUse(task, el, lists)) return void (await closeLists(run, el, { el, lists: [...lists, ...popups(run).filter((l) => isMenu(run, l))] }));
  const open = () => popups(run).some((l) => isMine(run, el, lists, l));
  if (open()) adapter.close(el);
  if (!(await until(() => !open(), run.t.settleMs / 4)) && !adapter.searchable) fire(el, "click");
}

/** Leave the field blank: no list open, no typed text. What the candidate did stays. */
async function giveUp(task: Task, reason: string, lists: List[]): Promise<ChoiceResult> {
  const { run, el, adapter, work } = task;
  if (!inUse(task, el, lists)) await leave(run, adapter, { el, lists }, task.box);
  else {
    const typed = task.typed !== null && (el as HTMLInputElement).value === task.typed;
    if (typed) typeText(el as HTMLInputElement, task.box); // first: some widgets take their highlighted row on closing
    await closeOwn(task, el, lists);
    if (typed && (el as HTMLInputElement).value === task.typed) typeText(el as HTMLInputElement, task.box);
    if (!work.inOwn) el.blur();
    await closeOwn(task, el, lists); // typing reopens menus
  }
  return no(work.tookOver && (reason !== NOT_KEPT || work.inOwn) ? TOUCHED : reason);
}

// A hidden native select

async function chooseBacked(task: Task): Promise<ChoiceResult> {
  const { run, el, adapter, o, work } = task;
  const select = adapter.select!(el)!;
  const options: FieldOption[] = backedOptions(el)!;
  let m: ReturnType<typeof matchChoice> = "none";
  for (const term of task.terms) if ((m = matchChoice(options, term, { safeOnly: o.safeOnly })) !== "none") break;
  if (m === "none") return no(NO_MATCH);
  if (m === "ambiguous") return no(TWO_MATCH);
  const { option, grade } = m;

  const before = Array.from(select.options, (x) => x.selected);
  const earlier = committedChoices(el);
  const tell = () => ["input", "change"].forEach((type) => select.dispatchEvent(new run.doc.defaultView!.Event(type, { bubbles: true })));
  const chosen = Array.from(select.options).find((x) => x.value === option.value && cleanText(x.textContent) === option.label)!;
  o.commit?.();
  if (!chosen.selected) {
    chosen.selected = true;
    tell();
  }
  const set = Array.from(select.options, (x) => x.selected);
  const shows = () => {
    const now = currentElement(el);
    return now !== null && adapterFor(now).family === "native" && holds(now, option.label, earlier, o.multiple);
  };
  if (await kept(shows, run.t.keepMs)) return { ok: true, label: option.label, grade };
  // Put back only what is still the engine's own doing.
  const holdsNow = (as: boolean[]) => as.length === select.options.length && as.every((on, i) => select.options[i].selected === on);
  if (!work.tookOver && (holdsNow(set) || holdsNow(before))) {
    Array.from(select.options).forEach((x, i) => (x.selected = before[i]));
    tell();
  }
  return no(work.tookOver ? TOUCHED : currentElement(el) ? NOT_KEPT : REPLACED);
}

// A text box with a results list

/**
 * Location-style typeahead: search for the first part of the value ("London" of "London, United
 * Kingdom") and take the one result with the same parts (matchPlace). Sites like Lever throw away
 * text that wasn't picked from the list.
 */
async function chooseResult(task: Task): Promise<ChoiceResult> {
  const { run, el, work, o, terms } = task;
  const open = await settleFor(run, work, TOUCHED);
  if (open) return no(open);
  const before = listsNow(run.doc);
  const [value] = terms;
  const part = value.split(/[,(]/)[0].trim();
  const query = part === value ? withoutLast(value) : part;
  if (query.length < MIN_QUERY) return no(NO_MATCH);
  el.focus();
  const there = new Map(results(el).map((r) => [r, r.textContent]));
  task.typed = query;
  work.asked = true;
  run.typedIn.set(el, there);
  typeText(el as HTMLInputElement, query);

  const find = () => {
    // What was there before the typing isn't an answer to it.
    const rows = newResults(el, there);
    const options = rows.map((r) => ({ value: cleanText(r.textContent), label: cleanText(r.textContent) }));
    return { rows, options, match: matchPlace(options, value, o) };
  };
  const end = Math.min(task.end, Date.now() + Math.min(run.t.listMs, TYPEAHEAD_MS));
  let found = find();
  let since = Date.now();
  while (!work.tookOver && Date.now() < end) {
    if (typeof found.match !== "string" && Date.now() - since >= run.t.stableMs) break;
    await sleep(Math.min(POLL_MS, run.t.stableMs));
    const next = find();
    if (JSON.stringify(next.options) !== JSON.stringify(found.options)) since = Date.now();
    found = next;
  }
  if (work.tookOver) return giveUp(task, TOUCHED, []);
  if (found.match === "ambiguous") return giveUp(task, TWO_MATCH, []);
  if (found.match === "none") return giveUp(task, NO_MATCH, []);
  return click(task, { ...found.match, row: found.rows[found.options.indexOf(found.match.option)] }, { before });
}
