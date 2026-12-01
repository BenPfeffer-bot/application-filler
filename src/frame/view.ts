/**
 * The field list's card, drawn from plain data. It runs inside the extension's own frame
 * (frame/list.ts), so the saved values it shows never enter the job site's page: the page can
 * neither read them (window.find, Selection) nor style them. Every user action goes back to the
 * content script as data; the frame decides nothing about the page.
 */

export interface EntryView {
  id: string;
  title: string;
  subtitle: string;
  origin: "cv" | "saved" | "answer";
}

export type ListCategory = "address" | "name" | "email" | "phone" | "other";

/** One line naming a field the card couldn't put back: the page's label (quoted when shown), then why. */
export interface FailedLine {
  label: string | null;
  text: string;
}

export type CardModel =
  | { phase: "list"; category: ListCategory; entries: EntryView[]; query: string; searching: boolean; menu: string | null; active: number }
  | { phase: "empty"; pageLabel: string }
  /** `value`: what the extension wrote (or the undo headline); `shown`: what the page shows instead, if it differs. */
  | { phase: "filled"; value: string; shown: string | null; failed?: FailedLine[] }
  | { phase: "draftOffer" }
  | { phase: "drafting" }
  | { phase: "draft"; text: string }
  | { phase: "error"; message: string; pageLabel: string }
  | { phase: "busy" };

/** A point in the frame's own coordinates, where a click landed. */
export interface Point {
  x: number;
  y: number;
}

/** `down`: when the click on it was pressed (Date.now()), added by the frame (list.ts), which saw the press. */
export type CardAction =
  | { a: "pick"; id: string; at: Point; down?: number }
  | { a: "undo"; at: Point; down?: number }
  | { a: "fillAll"; at: Point; down?: number }
  | { a: "draft"; at: Point; down?: number }
  | { a: "insert"; at: Point; down?: number }
  | { a: "close" }
  | { a: "settings" }
  | { a: "search" }
  | { a: "query"; q: string }
  | { a: "menu"; id: string }
  | { a: "key"; key: "ArrowDown" | "ArrowUp" | "Enter" | "Escape" };

const TITLES: Record<ListCategory, string> = { address: "Address", name: "Name", email: "Email", phone: "Phone", other: "Saved answers" };
const GLYPH: Record<ListCategory, string> = { address: "⌂", name: "A", email: "@", phone: "☏", other: "↺" };
const ORIGIN: Record<EntryView["origin"], string> = { cv: "CV", saved: "Saved", answer: "Answer" };

/** Page text is never the card's own sentence: quoted, marked as the page's, and short. */
export function pageQuote(text: string, max = 60): string {
  const t = text.replace(/\s+/g, " ").trim();
  return `On this page: “${t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t}”`;
}

export const LIST_CSS = `
.tools { display: inline-flex; gap: 2px; }
.tool { background: none; border: 0; color: var(--muted); line-height: 0; padding: 5px; border-radius: 6px; cursor: pointer; }
.tool:hover, .tool:focus-visible { color: var(--fg); background: var(--soft); outline: none; }
input[type=search] { box-sizing: border-box; width: 100%; font: inherit; padding: 6px 8px; border: 1px solid var(--line); border-radius: 8px; background: var(--bg); color: var(--fg); margin: 0 0 8px; }
.list { display: grid; gap: 4px; max-height: 260px; overflow: auto; margin: 0 0 8px; padding: 4px; border: 1px solid var(--line); border-radius: 10px; background: var(--soft); }
.row { display: flex; align-items: center; gap: 10px; padding: 8px; border-radius: 8px; cursor: pointer; position: relative; }
.row:hover, .row.active { background: var(--bg); }
.glyph { width: 30px; height: 30px; border-radius: 8px; display: grid; place-items: center; background: var(--bg); border: 1px solid var(--line); color: var(--muted); flex: none; font-size: 14px; }
.text { flex: 1; min-width: 0; }
.text b { display: block; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.text span { display: block; font-size: 11.5px; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tag { font-size: 10.5px; color: var(--muted); border: 1px solid var(--line); border-radius: 999px; padding: 0 6px; flex: none; }
.more { background: none; border: 0; color: var(--muted); font-size: 16px; padding: 2px 6px; border-radius: 6px; cursor: pointer; flex: none; }
.more:hover, .more:focus-visible { color: var(--fg); background: var(--soft); outline: none; }
.menu { position: absolute; right: 8px; top: 38px; z-index: 1; background: var(--bg); border: 1px solid var(--line); border-radius: 8px; box-shadow: 0 6px 18px rgba(15,18,30,.16); padding: 4px; }
.menu button { display: block; width: 100%; text-align: left; font: inherit; font-size: 12.5px; background: none; border: 0; color: var(--fg); padding: 6px 10px; border-radius: 6px; cursor: pointer; }
.menu button:hover { background: var(--soft); }
.page { font-size: 11.5px; color: var(--muted); font-style: italic; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
`;

const matches = (e: EntryView, q: string) => !q || `${e.title} ${e.subtitle}`.toLowerCase().includes(q.toLowerCase());

/** The entries a query leaves, in order: what arrows and Enter move through. */
export const shownEntries = (entries: EntryView[], query: string) => entries.filter((e) => matches(e, query));

const SVG_NS = "http://www.w3.org/2000/svg";
const ICON_PATHS: Record<string, string[]> = {
  search: ["M11 11l3.5 3.5", "M7 12.5a5.5 5.5 0 1 1 0-11 5.5 5.5 0 0 1 0 11z"],
  settings: ["M2 4h7", "M13 4h1", "M2 12h1", "M7 12h7", "M11 2v4", "M5 10v4"],
};

/**
 * Draws `model` into `card` (replacing what was there) and reports actions through `act`.
 * `real(e)` says whether an event is the person's own input; anything else is ignored.
 */
export function renderView(card: HTMLElement, model: CardModel, act: (a: CardAction) => void, real: (e: Event) => boolean): void {
  const doc = card.ownerDocument;
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
    const e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const at = (e: Event): Point => ({ x: (e as MouseEvent).clientX ?? 0, y: (e as MouseEvent).clientY ?? 0 });
  const button = (label: string, fn: (e: Event) => void, cls = "b", aria?: string) => {
    const b = el("button", cls, label);
    b.type = "button";
    if (aria) b.setAttribute("aria-label", aria);
    b.addEventListener("click", (e) => {
      if (!real(e)) return;
      e.stopPropagation();
      fn(e);
    });
    return b;
  };
  const svgIcon = (name: string) => {
    const svg = doc.createElementNS(SVG_NS, "svg");
    for (const [k, v] of [["viewBox", "0 0 16 16"], ["width", "16"], ["height", "16"], ["aria-hidden", "true"]]) svg.setAttribute(k, v);
    for (const d of ICON_PATHS[name]) {
      const path = doc.createElementNS(SVG_NS, "path");
      for (const [k, v] of [["d", d], ["fill", "none"], ["stroke", "currentColor"], ["stroke-width", "1.6"], ["stroke-linecap", "round"]]) path.setAttribute(k, v);
      svg.append(path);
    }
    return svg;
  };
  const toolButton = (name: string, fn: () => void, aria: string) => {
    const b = button("", fn, "tool", aria);
    b.append(svgIcon(name));
    return b;
  };
  const header = (title: string, withSearch: boolean) => {
    const top = el("div", "top");
    top.append(el("span", "logo", "A"), el("span", "title", title));
    const tools = el("span", "tools");
    if (withSearch) tools.append(toolButton("search", () => act({ a: "search" }), "Search"));
    tools.append(toolButton("settings", () => act({ a: "settings" }), "Settings"), button("×", () => act({ a: "close" }), "x", "Close"));
    top.append(tools);
    return top;
  };

  /** The page's own words for the field, quoted as the page's, when it has any. */
  const said = (label: string) => (label.trim() ? [el("p", "page", pageQuote(label))] : []);
  const parts: HTMLElement[] = [];
  const row = el("div", "row-actions row");
  const whole = () => button("Fill whole form", (e) => act({ a: "fillAll", at: at(e) }));
  switch (model.phase) {
    case "list": {
      const m = model;
      parts.push(header(TITLES[m.category], true));
      const list = el("div", "list");
      if (m.searching) {
        const box = el("input");
        box.type = "search";
        box.placeholder = "Search saved details";
        box.value = m.query;
        box.setAttribute("aria-label", "Search saved details");
        box.addEventListener("input", () => {
          // Filtered here, not redrawn, so the caret stays in the box.
          list.querySelectorAll<HTMLElement>("[role=option]").forEach((r) => (r.hidden = !shownEntries(m.entries, box.value).some((e) => e.id === r.dataset.id)));
          act({ a: "query", q: box.value });
        });
        box.addEventListener("keydown", (e) => {
          if (!real(e) || !["ArrowDown", "ArrowUp", "Enter", "Escape"].includes(e.key)) return;
          e.preventDefault();
          act({ a: "key", key: e.key as "ArrowDown" });
        });
        parts.push(box);
        queueMicrotask(() => {
          box.focus();
          box.setSelectionRange?.(box.value.length, box.value.length);
        });
      }
      list.setAttribute("role", "listbox");
      list.setAttribute("aria-label", TITLES[m.category]);
      m.entries.forEach((e, i) => {
        const r = el("div", `row${i === m.active ? " active" : ""}`);
        r.setAttribute("role", "option");
        r.setAttribute("aria-selected", String(i === m.active));
        r.dataset.id = e.id;
        r.hidden = !matches(e, m.query);
        const text = el("span", "text");
        text.append(el("b", undefined, e.title), el("span", undefined, e.subtitle));
        const more = button("⋯", () => act({ a: "menu", id: e.id }), "more", `More options for ${e.title}`);
        r.append(el("span", "glyph", GLYPH[m.category]), text, el("span", "tag", ORIGIN[e.origin]), more);
        if (m.menu === e.id) {
          const menu = el("div", "menu");
          menu.append(button("Edit in Settings", () => act({ a: "settings" }), ""));
          r.append(menu);
        }
        r.addEventListener("click", (ev) => real(ev) && act({ a: "pick", id: e.id, at: at(ev) }));
        list.append(r);
      });
      parts.push(list);
      row.append(whole());
      break;
    }
    case "empty":
      parts.push(header("This field", false), ...said(model.pageLabel), el("p", undefined, "Nothing saved for this field yet."));
      row.append(button("Add in Settings", () => act({ a: "settings" })), whole());
      break;
    case "filled":
      parts.push(header("Filled", false), el("div", "value", model.value));
      if (model.shown !== null) parts.push(el("p", "page", pageQuote(model.shown)));
      if (model.failed) {
        const box = el("div");
        box.setAttribute("role", "alert");
        for (const line of model.failed) box.append(el("p", "err", line.label === null ? `Another field: ${line.text}` : `${pageQuote(line.label)}. ${line.text}`));
        parts.push(box);
      } else row.append(button("Undo", (e) => act({ a: "undo", at: at(e) })));
      row.append(whole());
      break;
    case "draftOffer":
      parts.push(header("Open question", false), el("p", undefined, "Claude can write a first draft from your CV and this job posting. You read it before it goes in."));
      row.append(button("✦ Draft an answer", (e) => act({ a: "draft", at: at(e) }), "b primary"), whole());
      break;
    case "drafting": {
      const p = el("p");
      p.setAttribute("aria-live", "polite");
      p.append(el("span", "spin"), doc.createTextNode("Drafting… this can take up to 20 seconds."));
      parts.push(header("Open question", false), p);
      break;
    }
    case "draft":
      parts.push(header("Draft", false), el("div", "draft", model.text));
      row.append(button("Insert", (e) => act({ a: "insert", at: at(e) }), "b primary"), button("Try again", (e) => act({ a: "draft", at: at(e) })));
      break;
    case "error": {
      const p = el("p", "err", model.message);
      p.setAttribute("role", "alert");
      parts.push(header("This field", false), ...said(model.pageLabel), p);
      break;
    }
    case "busy":
      parts.push(header("Filling", false), el("p", undefined, "Filling the form… the review panel opens when it's done."));
      break;
  }
  if (row.childElementCount) parts.push(row);
  card.replaceChildren(...parts);
}
