// Random pages with fixed seeds, on fake time: lists, results, redraws, focus moves and the candidate come in any order.
// Whatever the order, nothing the Fill wasn't asked for may change, and "filled" must be what the page holds.
import { writeFileSync } from "node:fs";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import { startRun, type ChoiceRun, type ChoiceTimings } from "../src/core/choice.ts";
import { extractFields } from "../src/core/fields.ts";
import { applyAssignments } from "../src/core/fill.ts";
import type { Assignment } from "../src/core/ruleMatcher.ts";

const T: ChoiceTimings = { listMs: 400, stableMs: 40, keepMs: 120, settleMs: 160, probeBudgetMs: 20_000, chooseMs: 4000 };
const SEEDS = Array.from({ length: Number(process.env.RANDOM_SEEDS ?? 500) }, (_, i) => i + 1 + Number(process.env.RANDOM_FROM ?? 0));

/** mulberry32 */
function random(seed: number) {
  let a = seed * 0x9e3779b1;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { chance: (p: number) => next() < p, pick: <X>(of: readonly X[]): X => of[Math.floor(next() * of.length)], upTo: (n: number) => Math.floor(next() * n) };
}
type Random = ReturnType<typeof random>;

interface Control {
  label: string;
  kind: string;
  /** The labels it offers. */
  offers: string[];
  /** What the page holds, and what it displays. */
  value(): string;
  shown(): string;
  /** Something typed that isn't the choice. */
  text(): string;
  /** Its lists on show. */
  lists(): number;
  /** Its list is its own by the page: named by it alone, or drawn inside it. */
  own: boolean;
  redraw(): void;
  /** As the candidate answers it. */
  answer(value: string): void;
  /** What takes the focus in it, if anything does. */
  focusable(): HTMLElement | null;
  /** From now on it opens its list `ms` after it gets the focus. */
  opensOnFocus?(ms: number): void;
}

const trusted = new WeakSet<Event>();
const touch = (el: Element) => {
  const e = new MouseEvent("pointerdown", { bubbles: true });
  trusted.add(e);
  el.dispatchEvent(e);
};
const withoutTags = (el: Element) => [el, ...el.querySelectorAll("*")].forEach((n) => n.getAttributeNames().filter((a) => a.startsWith("data-af-")).forEach((a) => n.removeAttribute(a)));
const add = (html: string) => {
  const box = document.createElement("div");
  box.innerHTML = html;
  document.body.append(box);
  return box;
};
const YES_NO = ["Yes", "No"];
const COLOURS = ["Red", "Blue"];
const PLACES = ["Paris, France", "Paris, Texas, United States", "Lyon, France"];
/** Ends a page's listeners with its test. */
let page = new AbortController();

/** The Fill under way: which widget is at work when a row is clicked or a list comes. */
let current: ChoiceRun | null = null;
/** Rows clicked while another widget, or none, was at work. */
let wrong: string[] = [];
/** A widget's list came while another widget was at work. */
let crossed = false;
const atWork = () => current?.work?.el.id ?? null;
const clicked = (owner: string, label: string) => {
  const w = atWork();
  if (w !== owner) wrong.push(`${owner}'s row "${label}" clicked while ${w ?? "no widget"} was at work`);
};
const came = (owner: string) => {
  const w = atWork();
  if (w && w !== owner) crossed = true;
};
/** The page's own code after a choice in a dropdown: the focus goes to the next control (auto-advance). */
let afterChoice: ((id: string) => void) | null = null;
const stats = { seeds: 0, crossed: [] as number[], wrong: [] as number[] };
afterAll(() => process.env.RANDOM_STATS && writeFileSync(process.env.RANDOM_STATS, JSON.stringify({ ...stats, crossedShare: stats.crossed.length / stats.seeds })));

/** How late a list comes: at once, while the next widget waits for its own, much later, or never. */
const lateness = (r: Random) => r.pick([() => r.upTo(120), () => 500 + r.upTo(700), () => 500 + r.upTo(700), () => 500 + r.upTo(700), () => r.upTo(2400), () => 60_000])();

/** A dropdown with its own state. Its lists and results come however late, also once it was closed. */
function dropdown(n: number, r: Random): Control {
  const button = r.chance(0.3);
  // "host": it names an element that exists and stays empty; its list is drawn elsewhere.
  const naming = r.pick(["unique", "unique", "open", "none", "none", "missing", "shared", "shared", "host", "host"]);
  const search = !button && r.chance(0.5) ? r.pick(["only", "filter"] as const) : null;
  const inside = r.chance(0.2);
  const note = search && r.chance(0.5) ? r.pick(["body", "box", "list"] as const) : null;
  const texts = r.chance(0.75) ? YES_NO : COLOURS;
  const openMs = lateness(r);
  const keepsText = r.chance(0.5);
  const id = naming === "shared" ? "lb" : `list-${n}`;
  const label = `Question ${n}`;
  const box = add(`<label for="w${n}">${label}</label><div class="w"></div>`);
  const home = box.querySelector(".w")!;
  if (naming === "host") home.insertAdjacentHTML("beforeend", `<div id="host-${n}"></div>`);
  const state = { value: "", el: null as unknown as HTMLElement, list: null as HTMLElement | null, onFocus: -1, opening: false };
  const isInput = () => state.el instanceof HTMLInputElement;
  const box_ = () => state.el as HTMLInputElement;
  const close = () => {
    state.list?.remove();
    state.list = null;
    if (naming === "open") state.el.removeAttribute("aria-controls");
  };
  const set = (value: string) => {
    state.value = value;
    if (isInput()) box_().value = value;
    else state.el.textContent = value || "Select One";
  };
  const show = (rows: string[]) => {
    close();
    const list = document.createElement("div");
    list.setAttribute("role", "listbox");
    if (naming === "shared" || naming === "unique" || naming === "open") list.id = id;
    if (naming === "open") state.el.setAttribute("aria-controls", id);
    if (search) list.className = "virtual";
    for (const t of rows) {
      const row = Object.assign(document.createElement("div"), { textContent: t });
      row.setAttribute("role", "option");
      row.addEventListener("click", () => (clicked(`w${n}`, t), set(t), close(), afterChoice?.(`w${n}`)));
      list.append(row);
    }
    if (!rows.length) list.innerHTML = `<div class="no-results">No results</div>`;
    else came(`w${n}`);
    (inside ? home : document.body).append(list);
    state.list = list;
  };
  const bind = (el: HTMLElement) => {
    state.el = el;
    // One opening at a time: a click while its list is on the way, or a focus then, doesn't ask again.
    const open = (ms: number) => {
      if (state.opening || search === "only") return;
      state.opening = true;
      setTimeout(() => ((state.opening = false), show(texts)), ms);
    };
    el.addEventListener("click", () => (button && state.list ? close() : open(openMs)));
    el.addEventListener("focus", () => state.onFocus >= 0 && !state.list && open(state.onFocus));
    el.addEventListener("keydown", (e) => (e as KeyboardEvent).key === "Escape" && close());
    el.addEventListener("blur", () => {
      if (isInput() && !keepsText) box_().value = state.value;
    });
    if (!search) return;
    el.addEventListener("input", () => {
      const q = box_().value;
      if (state.value && q !== state.value) state.value = "";
      if (!q) return;
      if (note === "list") show([]);
      else if (note) {
        const says = Object.assign(document.createElement("div"), { className: "no-results", textContent: "No results" });
        (note === "box" ? home : document.body).append(says);
        setTimeout(() => says.remove(), 900);
      }
      const found = r.chance(0.5) ? texts : texts.filter((t) => t.toLowerCase().includes(q.toLowerCase()));
      setTimeout(() => show(found), lateness(r));
    });
  };
  const make = () => {
    const el = document.createElement(button ? "button" : "input");
    el.id = `w${n}`;
    if (button) {
      el.setAttribute("type", "button");
      el.setAttribute("aria-haspopup", "listbox");
    } else el.setAttribute("role", "combobox");
    if (naming === "unique" || naming === "shared") el.setAttribute("aria-controls", id);
    if (naming === "missing") el.setAttribute("aria-controls", `none-${n}`);
    if (naming === "host") el.setAttribute("aria-controls", `host-${n}`);
    return el;
  };
  const first = make();
  home.prepend(first);
  bind(first);
  set("");
  document.addEventListener("mousedown", (e) => box.isConnected && !box.contains(e.target as Node) && !state.list?.contains(e.target as Node) && close(), { signal: page.signal });
  return {
    label,
    offers: texts,
    kind: `${button ? "button" : "input"} ${naming}${search ? ` search-${search}` : ""}${inside ? " inside" : ""}${note ? ` note-${note}` : ""} ${texts[0]} open ${openMs}${keepsText ? " keepsText" : ""}`,
    value: () => state.value,
    shown: () => (isInput() ? box_().value : state.el.textContent === "Select One" ? "" : state.el.textContent!),
    text: () => (isInput() && box_().value !== state.value ? box_().value : ""),
    lists: () => (state.list?.isConnected && state.list.children.length ? 1 : 0),
    own: naming === "unique" || naming === "open" || inside,
    redraw: () => {
      const old = state.el;
      const el = make();
      old.replaceWith(el);
      bind(el);
      set(state.value);
    },
    answer: (value) => (touch(state.el), set(value)),
    focusable: () => state.el,
    opensOnFocus: (ms) => (state.onFocus = ms),
  };
}

/**
 * A text box or a plain button, not asked about, that opens a list of its own when it gets the
 * focus: in the body, named by nothing. Only a focus move opens it. A list a focus opens comes
 * within a widget's list time: the bound of the rule (a control that lost the focus longer ago owns no list).
 */
function focusBox(n: number, r: Random): Control {
  const button = r.chance(0.5);
  const label = `Other ${n}`;
  const openMs = r.upTo(T.listMs - 100);
  const box = add(button ? `<button type="button" id="f${n}">${label}</button>` : `<label for="f${n}">${label}</label><input id="f${n}" type="text">`);
  const el = box.querySelector<HTMLElement>(`#f${n}`)!;
  const state = { value: "", list: null as HTMLElement | null };
  const set = (value: string) => {
    state.value = value;
    if (!button) (el as HTMLInputElement).value = value;
  };
  const close = () => (state.list?.remove(), (state.list = null));
  el.addEventListener("focus", () =>
    setTimeout(() => {
      if (state.list) return;
      const list = document.createElement("div");
      list.setAttribute("role", "listbox");
      for (const t of YES_NO) {
        const row = Object.assign(document.createElement("div"), { textContent: t });
        row.setAttribute("role", "option");
        row.addEventListener("click", () => (clicked(`f${n}`, t), set(t), close()));
        list.append(row);
      }
      came(`f${n}`);
      document.body.append(list);
      state.list = list;
    }, openMs),
  );
  el.addEventListener("keydown", (e) => e.key === "Escape" && close());
  document.addEventListener("mousedown", (e) => box.isConnected && !box.contains(e.target as Node) && !state.list?.contains(e.target as Node) && close(), { signal: page.signal });
  return {
    label,
    offers: YES_NO,
    kind: `focus ${button ? "button" : "text"} open ${openMs}`,
    value: () => state.value,
    shown: () => state.value,
    text: () => (!button && (el as HTMLInputElement).value !== state.value ? (el as HTMLInputElement).value : ""),
    lists: () => (state.list?.isConnected ? 1 : 0),
    own: false,
    redraw: () => {},
    answer: (value) => (touch(el), set(value)),
    focusable: () => el,
  };
}

/**
 * A plain text box the Fill is asked to write (no role, no hint of a list), whose page shows suggestions
 * at body level, named by nothing, within a list's time of each input: Google Places on a plain field.
 * `closes`: they close on Escape in it or a click outside; else only a click on one does.
 */
function suggestBox(n: number, r: Random): Control {
  const label = `Note ${n}`;
  const closes = r.chance(0.5);
  const openMs = r.upTo(T.listMs - 100);
  const box = add(`<label for="n${n}">${label}</label><input id="n${n}" type="text">`);
  const el = box.querySelector<HTMLInputElement>(`#n${n}`)!;
  const state = { list: null as HTMLElement | null };
  const close = () => (state.list?.remove(), (state.list = null));
  el.addEventListener("input", () =>
    setTimeout(() => {
      if (state.list || !el.value) return;
      const list = document.createElement("ul");
      list.setAttribute("role", "listbox");
      for (const t of [...YES_NO, ...COLOURS]) {
        const row = Object.assign(document.createElement("li"), { textContent: t });
        row.setAttribute("role", "option");
        row.addEventListener("click", () => (clicked(`n${n}`, t), (el.value = t), close()));
        list.append(row);
      }
      came(`n${n}`);
      document.body.append(list);
      state.list = list;
    }, openMs),
  );
  if (closes) {
    el.addEventListener("keydown", (e) => e.key === "Escape" && close());
    document.addEventListener("mousedown", (e) => e.target !== el && !state.list?.contains(e.target as Node) && close(), { signal: page.signal });
  }
  return {
    label,
    offers: ["Ann Lee"],
    kind: `suggest open ${openMs}${closes ? " closes" : ""}`,
    value: () => el.value,
    shown: () => el.value,
    text: () => "",
    // A list nothing can close may stay.
    lists: () => (state.list?.isConnected && closes ? 1 : 0),
    own: false,
    redraw: () => {},
    answer: () => {},
    focusable: () => el,
  };
}

/** A location box with a results list beside it (Lever): text that wasn't picked from the results is dropped. */
function typeahead(n: number, r: Random): Control {
  const label = `Question ${n}`;
  const box = add(`<label for="w${n}">${label}</label><div class="t"><input id="w${n}" type="text"><div class="dropdown-results"></div></div>`);
  const results = box.querySelector<HTMLElement>(".dropdown-results")!;
  // Rows that look like any list's options, or plain ones.
  const asOptions = r.chance(0.5);
  const keepsText = r.chance(0.5);
  const state = { value: "" };
  const el = () => box.querySelector("input")!;
  const set = (value: string) => {
    state.value = value;
    el().value = value;
  };
  const show = (q: string) => {
    results.replaceChildren();
    for (const t of PLACES.filter((p) => p.toLowerCase().startsWith(q.toLowerCase()) || r.chance(0.3))) {
      const row = Object.assign(document.createElement(asOptions ? "li" : "div"), { textContent: t });
      if (asOptions) row.setAttribute("role", "option");
      row.addEventListener("click", () => (clicked(`w${n}`, t), set(t), results.replaceChildren()));
      results.append(row);
    }
    if (results.children.length) came(`w${n}`);
  };
  const bind = (input: HTMLInputElement) => {
    input.addEventListener("input", () => {
      const q = input.value;
      if (state.value && q !== state.value) state.value = "";
      if (q) setTimeout(() => show(q), lateness(r));
      else results.replaceChildren();
    });
    input.addEventListener("keydown", (e) => e.key === "Escape" && results.replaceChildren());
    // Its results close when it loses the focus; results of a search still under way come all the same.
    input.addEventListener("blur", () => {
      results.replaceChildren();
      if (!keepsText) input.value = state.value;
    });
  };
  bind(el());
  document.addEventListener("mousedown", (e) => box.isConnected && !box.contains(e.target as Node) && results.replaceChildren(), { signal: page.signal });
  return {
    label,
    offers: PLACES,
    kind: `typeahead${asOptions ? " options" : ""}${keepsText ? " keepsText" : ""}`,
    value: () => state.value,
    shown: () => el().value,
    text: () => (el().value !== state.value ? el().value : ""),
    lists: () => (results.children.length ? 1 : 0),
    own: false,
    redraw: () => {
      const copy = el().cloneNode() as HTMLInputElement;
      withoutTags(copy);
      el().replaceWith(copy);
      bind(copy);
      set(state.value);
    },
    answer: (value) => (touch(el()), set(value)),
    focusable: el,
  };
}

/** A hidden native select drawn as a select2 box: the box shows what the select holds, maybe a little later. */
function select2(n: number, r: Random): Control {
  const label = `Question ${n}`;
  const texts = r.chance(0.75) ? YES_NO : COLOURS;
  const lag = r.chance(0.3) ? r.upTo(300) : 0;
  const box = add(
    `<label for="s${n}" id="l${n}">${label}</label><select id="s${n}" class="select2-hidden-accessible"><option value="">Pick</option>${texts.map((t, i) => `<option value="${i + 1}">${t}</option>`).join("")}</select>` +
      `<span class="select2 select2-container"><span class="select2-selection" id="w${n}" role="combobox" aria-labelledby="l${n}"><span class="select2-selection__rendered">Pick</span></span></span>`,
  );
  const select = box.querySelector("select")!;
  const now = () => (select.value ? select.selectedOptions[0].textContent! : "");
  const draw = () => (box.querySelector(".select2-selection__rendered")!.textContent = now() || "Pick");
  select.addEventListener("change", () => (lag ? setTimeout(draw, lag) : draw()));
  const rendered = () => box.querySelector(".select2-selection__rendered")!.textContent!;
  return {
    label,
    offers: texts,
    kind: `select2 ${texts[0]}${lag ? ` lag ${lag}` : ""}`,
    value: now,
    shown: () => (rendered() === "Pick" ? "" : rendered()),
    text: () => "",
    lists: () => 0,
    own: true,
    redraw: () => {
      const span = box.querySelector(".select2-selection")!;
      const copy = span.cloneNode(true) as HTMLElement;
      withoutTags(copy);
      span.replaceWith(copy);
    },
    answer: (value) => {
      touch(box.querySelector(".select2-selection")!);
      select.selectedIndex = [...select.options].findIndex((o) => o.textContent === value);
      select.dispatchEvent(new Event("change", { bubbles: true }));
    },
    focusable: () => null,
  };
}

function radios(n: number, r: Random): Control {
  const label = `Question ${n}`;
  const values = r.chance(0.7);
  const type = r.chance(0.7) ? "radio" : "checkbox";
  const texts = r.chance(0.75) ? YES_NO : COLOURS;
  const row = (t: string) => `<div class="row"><input type="${type}" name="q${n}" id="r${n}${t}"${values ? ` value="${t}"` : ""} data-says="${t}"><label for="r${n}${t}">${t}</label></div>`;
  const box = add(`<fieldset><legend>${label}</legend>${texts.map(row).join("")}</fieldset>`);
  const on = () => [...box.querySelectorAll<HTMLInputElement>("input:checked")].map((i) => i.dataset.says).join();
  const how = r.pick(["one", "swap", "all"] as const);
  return {
    label, offers: texts, kind: `${type}${values ? "" : " no values"} redraw-${how} ${texts[0]}`, value: on, shown: on, text: () => "", lists: () => 0, own: true,
    redraw: () => {
      const rows = [...box.querySelectorAll(".row")];
      if (how === "swap") return rows[0].before(rows[1]);
      const target = how === "one" ? rows[0] : box.querySelector("fieldset")!;
      const copy = target.cloneNode(true) as HTMLElement;
      withoutTags(copy);
      if (how === "all") copy.querySelectorAll("input").forEach((i) => (i.checked = false));
      target.replaceWith(copy);
    },
    answer: (value) => {
      const i = box.querySelector<HTMLInputElement>(`[data-says="${value}"]`)!;
      touch(i);
      box.querySelectorAll("input").forEach((x) => (x.checked = x === i));
    },
    focusable: () => box.querySelector("input"),
  };
}

function select(n: number, r: Random): Control {
  const label = `Question ${n}`;
  const tagged = r.chance(0.5);
  const texts = r.chance(0.75) ? YES_NO : COLOURS;
  const box = add(`<label>${label} <select${tagged ? ` id="s${n}"` : ""}><option value="">-</option><option value="1">${texts[0]}</option><option value="2">${texts[1]}</option></select></label>`);
  const el = () => box.querySelector("select")!;
  const how = r.pick(["blank", "swap"] as const);
  const now = () => (el().value ? el().selectedOptions[0].textContent! : "");
  return {
    label, offers: texts, kind: `select ${how}${tagged ? " id" : ""} ${texts[0]}`, value: now, shown: now, text: () => "", lists: () => 0, own: true,
    redraw: () => {
      if (how === "swap") {
        const was = now();
        el().innerHTML = `<option value="">-</option><option value="1">${texts[1]}</option><option value="2">${texts[0]}</option>`;
        el().selectedIndex = [...el().options].findIndex((o) => o.textContent === (was || "-"));
        return;
      }
      const copy = el().cloneNode(true) as HTMLSelectElement;
      withoutTags(copy);
      copy.selectedIndex = 0;
      el().replaceWith(copy);
    },
    answer: (value) => (touch(el()), (el().selectedIndex = [...el().options].findIndex((o) => o.textContent === value))),
    focusable: el,
  };
}

beforeEach(() => {
  page = new AbortController();
  document.body.innerHTML = "";
  wrong = [];
  crossed = false;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
});
afterEach(() => {
  page.abort();
  current = null;
  afterChoice = null;
  vi.useRealTimers();
  document.body.innerHTML = "";
});

const KINDS = [dropdown, dropdown, dropdown, dropdown, dropdown, dropdown, typeahead, select2, radios, select];

it.each(SEEDS)("seed %i", async (seed) => {
  const r = random(seed);
  const controls = Array.from({ length: 3 + r.upTo(2) }, (_, n) => r.pick(KINDS)(n, r));
  // Focus moves draw from their own sequence: without them, each seed is the page it was before.
  const f = random(seed + 7_919_000);
  /** Controls that open a list when they get the focus. */
  const onFocus = new Set<Control>();
  for (const c of controls) if (c.opensOnFocus && f.chance(0.5)) (onFocus.add(c), c.opensOnFocus(f.upTo(T.listMs - 100)));
  const boxes = Array.from({ length: f.upTo(3) }, (_, n) => focusBox(n, f));
  const all = [...controls, ...boxes];
  // Written text boxes with late suggestions draw from a third sequence, on some pages only: the others are as they were.
  const g = random(seed + 15_485_863);
  const notes = g.chance(0.3) ? [suggestBox(0, g)] : [];
  const every = [...all, ...notes];
  const run = startRun(document, T, { isUserEvent: (e) => trusted.has(e) });
  current = run;
  const fields = extractFields(document);
  const wanted = new Map<Control, string>();
  const assignments: Assignment[] = [];
  const answers = r.pick([YES_NO, [...YES_NO, ...COLOURS], [...YES_NO, "Maybe", "Bocconi School"]]);
  for (const c of controls) {
    if (r.chance(0.15)) continue;
    const value = c.offers === PLACES ? r.pick(["Paris, France", "Lyon, France", "Paris"]) : r.pick(answers);
    const f = fields.find((x) => x.label.startsWith(c.label))!;
    wanted.set(c, value);
    assignments.push({ fieldId: f.id, value, source: "llm", origin: "cv", confidence: "high" });
  }
  for (const c of notes) {
    wanted.set(c, c.offers[0]);
    assignments.push({ fieldId: fields.find((x) => x.label.startsWith(c.label))!.id, value: c.offers[0], source: "llm", origin: "cv", confidence: "high" });
  }
  const story: string[] = [];
  const theirs = new Map<Control, string>();
  const redrawn = new Set<Control>();
  /** Controls a focus move went to: a list that opens there is the page's doing. And those the candidate pressed Tab in. */
  const focused = new Set<Control>();
  const keyed = new Set<Control>();
  let touched = false;
  for (const c of controls) {
    if (r.chance(0.3)) {
      const at = r.upTo(2500);
      story.push(`${c.label} redrawn at ${at}`);
      setTimeout(() => (redrawn.add(c), c.redraw()), at);
    }
    if (r.chance(0.2)) {
      const at = r.upTo(2500);
      const value = r.pick(c.offers);
      story.push(`${c.label} answered ${value} by the candidate at ${at}`);
      setTimeout(() => (theirs.set(c, value), (touched = true), c.answer(value)), at);
    }
  }
  if (f.chance(0.4)) {
    story.push("the page moves the focus to the next control after each choice");
    afterChoice = (id) => {
      const next = all.slice(all.findIndex((c) => c.focusable()?.id === id) + 1).find((c) => c.focusable());
      if (next) setTimeout(() => (focused.add(next), next.focusable()?.focus()), 10);
    };
  }
  // Mostly while a widget waits for its list.
  for (let k = 1 + f.upTo(3); k > 0; k--) {
    const at = f.chance(0.6) ? 300 + f.upTo(1500) : f.upTo(2500);
    const c = f.pick(all);
    const by = f.pick(["page", "page", "candidate"] as const);
    story.push(`${c.label} focused by the ${by} at ${at}`);
    setTimeout(() => {
      const to = c.focusable();
      if (!to) return;
      focused.add(c);
      // The candidate presses Tab where the focus is.
      if (by === "candidate") {
        const e = new KeyboardEvent("keydown", { key: "Tab", bubbles: true });
        const from = document.activeElement ?? document.body;
        const inIt = all.find((x) => x.focusable()?.contains(from));
        if (inIt) keyed.add(inIt);
        trusted.add(e);
        from.dispatchEvent(e);
        touched = true;
      }
      to.focus();
    }, at);
  }
  const before = new Map(every.map((c) => [c, c.value()]));
  // The page goes on for a while before the Fill writes, as when the model is asked.
  await vi.advanceTimersByTimeAsync(r.chance(0.5) ? 0 : r.upTo(800));

  let result: Awaited<ReturnType<typeof applyAssignments>> | null = null;
  let failed: unknown;
  /** The page when the Fill ended: what happens right after isn't its doing. */
  let end = new Map<Control, { value: string; shown: string; text: string; lists: number; touched: boolean; redrawn: boolean; theirs?: string }>();
  /** The candidate had a list open when the Fill ended: one of a control they used, or one nobody owns once they used the page. */
  let theirsOpen = false;
  applyAssignments(document, fields, assignments, null, undefined, run).then((x) => {
    result = x;
    end = new Map(every.map((c) => [c, { value: c.value(), shown: c.shown(), text: c.text(), lists: c.lists(), touched, redrawn: redrawn.has(c), theirs: theirs.get(c) }]));
    theirsOpen = every.some((c) => c.lists() > 0 && (theirs.has(c) || keyed.has(c) || (!c.own && touched)));
  }, (e) => (failed = e));
  for (let ms = 0; !result && !failed && ms < 120_000; ms += 20) await vi.advanceTimersByTimeAsync(20);
  run.end();
  expect(failed).toBeUndefined();
  const { filled, changed, skipped } = result!;

  const told = `seed ${seed}\n${every.map((c) => `${c.label}: ${c.kind}; asked ${wanted.get(c)}; holds ${c.value()}; shows ${c.shown()}`).join("\n")}\n${story.join("\n")}\nfilled ${JSON.stringify(result!.shown)} skipped ${JSON.stringify(skipped)} changed ${JSON.stringify(changed)}`;
  const label = (id: string) => fields.find((f) => f.id === id)!.label;
  const isFilled = (c: Control) => filled.some((id) => label(id).startsWith(c.label));
  const check = () => {
    for (const c of every) {
      const now = c.value();
      const right = [before.get(c), wanted.get(c), theirs.get(c), ...(redrawn.has(c) ? [""] : [])];
      expect(right, `${c.label} holds what nobody asked for\n${told}`).toContain(now);
      // Not filled, not answered, not drawn again: as it was, whatever `changed` lists.
      if (!isFilled(c) && !theirs.has(c) && !redrawn.has(c)) expect(now, `${c.label} isn't filled, yet changed\n${told}`).toBe(before.get(c));
    }
  };
  stats.seeds++;
  if (crossed) stats.crossed.push(seed);
  if (wrong.length) stats.wrong.push(seed);
  expect(wrong, `a row clicked for another widget\n${told}`).toEqual([]);
  check();
  for (const c of every) {
    const at = end.get(c)!;
    if (isFilled(c)) expect([at.value, at.shown], `${c.label} reported filled\n${told}`).toEqual([wanted.get(c), wanted.get(c)]);
    if (at.redrawn) continue;
    if (at.theirs) expect(at.value, `${c.label}: the candidate's answer\n${told}`).toBe(at.theirs);
    expect(at.text, `${c.label}: text left\n${told}`).toBe("");
    // A list may stay for a control the candidate answered; and (M4, parked) one nobody owns, once they used the page;
    // and one a focus move opened, which the page did (only a control that opens a list on focus can); and one the candidate pressed a key in.
    const pageOpened = focused.has(c) && (onFocus.has(c) || boxes.includes(c));
    // And (M1) any of ours while the candidate had a list open: no Escape is sent then, since it could close theirs.
    if (!at.theirs && !pageOpened && !keyed.has(c) && !theirsOpen && (c.own || !at.touched)) expect(at.lists, `${c.label}: list left open\n${told}`).toBe(0);
  }
  // What was still under way comes after the Fill, and changes nothing.
  await vi.advanceTimersByTimeAsync(4000);
  expect(wrong, `a row clicked for another widget after the Fill\n${told}`).toEqual([]);
  check();
});
