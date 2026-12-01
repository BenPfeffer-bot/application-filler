/**
 * Field list: on sites where suggestions are on, recognised fields get a small icon at their
 * right edge, and clicking into a blank field (or the icon) opens a list under it with
 * everything saved for that kind of field: addresses, emails, phones, name variants, past
 * answers. Picking an address or a name fills its whole block, with undo. Open questions
 * offer a draft. The page holds no profile: each opening asks the background for one field's
 * entries.
 *
 * Nothing the list shows is rendered in the page. The card is the extension's own frame
 * (frame/list.ts) inside a closed shadow root, fed over a private port; the page side holds
 * only the icons and that frame. The list opens only after the candidate's own click or Tab
 * onto the field (a script's focus() opens nothing), and a pick counts only while the frame
 * is seen: not transparent, hidden or covered where the click landed.
 */
import { applyAssignments, setNativeValue } from "../core/fill.ts";
import { extractFields, FILLING_ATTR, findElements, isVisible, SUGGEST_ATTR, type FieldDescriptor } from "../core/fields.ts";
import { fieldState, isList, undoFailedText, undoInOrder } from "../core/review.ts";
import type { Assignment } from "../core/ruleMatcher.ts";
import { blockFields, fieldCategory, type Entry, type EntryList } from "../core/vault.ts";
import { FRAME_PAGE, FRAME_PORT, type FromFrame, type ListUse, type ToFrame } from "../frame/protocol.ts";
import { shownEntries, type CardAction, type CardModel, type FailedLine, type Point } from "../frame/view.ts";
import { shadowMode, userOnly } from "./guard.ts";

export interface SuggestDeps {
  /** Entries for one field (null when the site is off or the background refuses). */
  ask(field: FieldDescriptor): Promise<EntryList | null>;
  fillAll(): Promise<unknown>;
  draft(field: FieldDescriptor): Promise<{ answer: string }>;
  openSettings(): void;
}

export interface SuggestController {
  stop(): void;
}

/** Where the card is drawn: the extension's frame in the extension, a stand-in in unit tests. */
export interface Surface {
  /** The element on the page that shows the card (placed, sized and checked for visibility). */
  readonly element: HTMLElement;
  show(model: CardModel): void;
  hide(): void;
  /** Records a use of the list in Activity (label and kind of entry, never a value). */
  used(u: ListUse): void;
  /**
   * Whether the browser itself reports the card as seen (the frame's IntersectionObserver v2), and
   * has for `STEADY_MS`, unmoved and unchanged, before `down` (when a click was pressed; null: now, for a key).
   */
  seen(down: number | null): boolean;
  stop(): void;
}
export type MountSurface = (root: ShadowRoot, events: { act(a: CardAction): void; resized(): void }) => Surface;

const HOST_ID = "application-filler-suggest";
/** The Fill session's own card: while it's on the page, it does this job. */
const SESSION_HOST_ID = "application-filler-inline";
/** Tags of the icon scan: separate again, so a rescan never renumbers the list's fields. */
const ICON_ATTR = "data-af-iid";
const MAX_ICONS = 80;
/** How long a click or Tab onto a field still opens its list when the focus arrives. */
const GESTURE_MS = 1000;

/** The card's headline after an undo that put some fields back but not all. */
const PARTLY_BACK = "Put back; these weren't:";

const HOST_CSS = `
:host { all: initial; }
.icon { position: fixed; z-index: 2147483646; width: 20px; height: 20px; padding: 0; border: 0; border-radius: 5px; cursor: pointer;
  background: linear-gradient(135deg, #4f46e5, #7c3aed); color: #fff; font: 700 11px/20px system-ui, sans-serif; text-align: center; opacity: .85; }
.icon:hover, .icon:focus-visible { opacity: 1; outline: 2px solid #c4b5fd; outline-offset: 1px; }
.frame { position: fixed; z-index: 2147483647; border: 0; border-radius: 12px; background: transparent; color-scheme: normal; height: 160px;
  box-shadow: 0 10px 30px rgba(15, 18, 30, .16), 0 2px 6px rgba(15, 18, 30, .08); }
.frame[hidden] { display: none; }
`;

type View =
  | { phase: "list"; list: EntryList & { category: Exclude<EntryList["category"], "draft"> }; query: string; searching: boolean; menu: string | null; active: number }
  | { phase: "empty" }
  /** `failed`: one line per field undo didn't put back, or the page changed, naming it. */
  | { phase: "filled"; value: string; shown: string | null; undo: () => void; failed?: FailedLine[] }
  | { phase: "draftOffer" }
  | { phase: "drafting" }
  | { phase: "draft"; text: string }
  | { phase: "error"; message: string }
  | { phase: "busy" };

const same = (a: string, b: string) => a.replace(/\s+/g, " ").trim().toLowerCase() === b.replace(/\s+/g, " ").trim().toLowerCase();

/** A transform that only moves the element: anything else (scale, rotation, skew, depth) changes what is seen. */
function onlyMoves(transform: string): boolean {
  const t = transform?.trim();
  if (!t || t === "none" || /^(translate[XY]?\([^)]*\)\s*)+$/.test(t)) return true; // 2D moves, as written
  const m = /^matrix(3d)?\(([^)]*)\)$/.exec(t); // as computed
  if (!m) return false;
  const v = m[2].split(",").map(Number);
  if (v.some(Number.isNaN)) return false;
  if (!m[1]) return v.length === 6 && v[0] === 1 && v[1] === 0 && v[2] === 0 && v[3] === 1;
  // matrix3d: identity apart from x and y translation (a z translation shrinks it under a perspective).
  const id = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, null, null, 0, 1];
  return v.length === 16 && id.every((x, i) => x === null || v[i] === x);
}

const unset = (v: string | null | undefined) => !v || v === "none" || v === "normal" || v === "auto";

/**
 * Whether an element's own style changes how it, and everything inside it, is painted: see-through,
 * hidden, filtered, clipped, masked, blended with what is under it, scaled, rotated or zoomed.
 */
function alters(cs: CSSStyleDeclaration): boolean {
  const opacity = parseFloat(cs.opacity);
  if (!Number.isNaN(opacity) && opacity < 1) return true;
  if (cs.visibility === "hidden" || cs.visibility === "collapse" || cs.display === "none") return true;
  if (!onlyMoves(cs.transform)) return true;
  const zoom = parseFloat(cs.getPropertyValue("zoom"));
  if (!Number.isNaN(zoom) && zoom !== 1) return true;
  for (const prop of ["filter", "backdrop-filter", "-webkit-backdrop-filter", "clip-path", "mask-image", "-webkit-mask-image", "-webkit-mask-box-image-source", "scale", "rotate", "offset-path"]) {
    if (!unset(cs.getPropertyValue(prop))) return true;
  }
  return !unset(cs.getPropertyValue("mix-blend-mode"));
}

/**
 * True when the card can be seen where the candidate acted: the frame and every element above
 * it (through shadow roots) painted as is (`alters`), and the topmost element at the click point
 * is the list's own host. For a key, which has no point, the whole card must be on top: its
 * centre and its four corners (inside the rounded edge).
 */
export function shownToCandidate(host: HTMLElement, el: HTMLElement, at: Point | null): boolean {
  const doc = el.ownerDocument;
  const win = doc.defaultView;
  if (!win || !host.isConnected || el.hidden) return false;
  for (let n: Element | null = el; n; n = n.parentElement ?? ((n.getRootNode() as Partial<ShadowRoot>).host ?? null)) {
    if (alters(win.getComputedStyle(n))) return false;
  }
  const r = el.getBoundingClientRect();
  const IN = 14; // past the card's 12px rounded corner
  const points: [number, number][] = at
    ? [[r.left + at.x, r.top + at.y]]
    : [[r.left + r.width / 2, r.top + r.height / 2], [r.left + IN, r.top + IN], [r.right - IN, r.top + IN], [r.left + IN, r.bottom - IN], [r.right - IN, r.bottom - IN]];
  if (typeof doc.elementsFromPoint !== "function") return false;
  return points.every(([x, y]) => doc.elementsFromPoint(x, y)[0] === host);
}

/**
 * Where Tab goes from `from` (Shift+Tab with `back`): the next element in the page's tab order,
 * as the browser walks it (positive tabindex first, then document order; one stop per radio group).
 * Null when `from` isn't a stop this can place, so nothing counts as natural.
 */
export function nextTabStop(doc: Document, from: Element, back: boolean): Element | null {
  const layout = doc.documentElement.getClientRects().length > 0;
  const stops = Array.from(doc.querySelectorAll<HTMLElement>("*")).filter((el) => {
    if (el.tabIndex < 0 || el.id === HOST_ID) return false;
    if ((el instanceof HTMLAnchorElement || el instanceof HTMLAreaElement) && !el.hasAttribute("href")) return false;
    if (el instanceof HTMLInputElement && el.type === "hidden") return false;
    if (el.matches(":disabled") || el.closest("[inert]")) return false;
    return isVisible(el) && (!layout || el.getClientRects().length > 0);
  });
  const order = [...stops.filter((el) => el.tabIndex > 0).sort((a, b) => a.tabIndex - b.tabIndex), ...stops.filter((el) => el.tabIndex === 0)];
  const start = from === doc.body || from === doc.documentElement ? (back ? order.length : -1) : order.indexOf(from as HTMLElement);
  if (start < 0 && from !== doc.body && from !== doc.documentElement) return null;
  const radio = (el: Element) => (el instanceof HTMLInputElement && el.type === "radio" && el.name ? el : null);
  const sameGroup = (a: HTMLInputElement, b: HTMLInputElement) => a.name === b.name && a.form === b.form;
  const own = radio(from);
  for (let i = start + (back ? -1 : 1); i >= 0 && i < order.length; i += back ? -1 : 1) {
    const el = order[i];
    const r = radio(el);
    if (r && own && sameGroup(r, own)) continue; // the rest of the group Tab is leaving
    if (r && !r.checked && order.some((x) => radio(x)?.checked && sameGroup(radio(x)!, r))) continue; // a group's stop is its checked radio
    return el;
  }
  return null;
}

/**
 * How long the card must have been in view, unmoved and unchanged, before a click or key on it
 * counts: Chrome's own autofill list ignores early clicks for as long. A click pressed sooner, or
 * a key typed sooner, does nothing (the list stays open, so the candidate just tries again).
 */
export const STEADY_MS = 500;

/** The part of a card that decides what sits where: an arrow moving the active row changes none of it. */
const layoutOf = (m: CardModel) => JSON.stringify(m.phase === "list" ? { ...m, active: 0 } : m);

/**
 * The extension's own frame. Its URL carries a fresh random nonce in the fragment, which the page
 * can't read (the iframe sits in the closed root, and a cross-origin location can't be read).
 * Once the frame has loaded, the content script posts it the port, with the nonce, to the
 * extension's origin only; the frame takes only a port carrying its own nonce, and says nothing
 * to its parent. If the page navigates the frame anywhere else, the frame is thrown away and a
 * fresh one (with a fresh nonce) made at the next opening.
 */
export const mountFrame: MountSurface = (root, events) => {
  const doc = root.ownerDocument;
  const win = doc.defaultView!;
  const origin = `chrome-extension://${chrome.runtime.id}`;
  let frame: HTMLIFrameElement | null = null;
  let port: MessagePort | null = null;
  let last: ToFrame | null = null;
  let seen = false; // what the frame last said Chrome sees of it
  /** Since when the card has been seen where it is now, unchanged; null while it isn't. */
  let steadySince: number | null = null;
  let steadyAt = "";
  let layout = "";
  let watching = 0;
  const holder = doc.createElement("div"); // stands in for the frame before the first opening
  holder.hidden = true;
  const surface = { element: holder as HTMLElement } as Surface & { element: HTMLElement };

  const where = () => {
    const r = frame?.getBoundingClientRect();
    return r ? `${r.left},${r.top},${r.width},${r.height}` : "";
  };
  /** The card changed, moved, or came into or out of view: the candidate's time to see it starts again. */
  const restart = () => {
    steadySince = seen && frame && !frame.hidden ? Date.now() : null;
    steadyAt = where();
  };
  // A move the page makes (scroll, a translate on an ancestor) restarts the clock too: checked each frame while shown.
  const watch = () => {
    watching = 0;
    if (!frame || frame.hidden) return;
    if (where() !== steadyAt) restart();
    watching = win.requestAnimationFrame(watch);
  };

  const connect = (f: HTMLIFrameElement, nonce: string) => {
    const ch = new MessageChannel();
    port = ch.port1;
    port.onmessage = (m: MessageEvent<FromFrame>) => {
      const d = m.data;
      if ("act" in d) {
        // A click carries the time it was pressed; one without it isn't the frame's.
        if ("at" in d.act && typeof d.act.down !== "number") return;
        events.act(d.act);
      } else if ("seen" in d) {
        const was = seen;
        seen = d.seen === true;
        if (seen !== was) restart();
      } else if ("height" in d && frame && Number.isFinite(d.height)) {
        frame.style.height = `${Math.min(Math.max(d.height, 40), 600)}px`;
        events.resized();
      }
    };
    f.contentWindow!.postMessage({ type: FRAME_PORT, nonce }, origin, [ch.port2]);
    if (last) port.postMessage(last);
  };

  const drop = () => {
    port?.close();
    port = null;
    seen = false;
    steadySince = null;
    layout = "";
    frame?.remove();
    frame = null;
    surface.element = holder;
  };
  const make = () => {
    const f = doc.createElement("iframe");
    const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
    f.className = "frame";
    f.title = "Application Filler";
    f.setAttribute("allow", "");
    f.hidden = true;
    let loads = 0;
    f.addEventListener("load", () => {
      if (frame !== f) return;
      if (++loads === 1) return connect(f, nonce);
      // Navigated away from our page: not ours any more.
      drop();
      events.act({ a: "close" });
    });
    f.src = `${chrome.runtime.getURL(FRAME_PAGE)}#${nonce}`;
    holder.replaceWith(f);
    if (!f.isConnected) root.append(f);
    frame = f;
    surface.element = f;
  };
  root.append(holder);

  surface.show = (model) => {
    if (!frame) make();
    last = { show: model };
    port?.postMessage(last);
    const shown = !frame!.hidden;
    frame!.hidden = false;
    const next = layoutOf(model);
    if (!shown || next !== layout) restart();
    layout = next;
    if (!watching) watching = win.requestAnimationFrame(watch);
  };
  surface.hide = () => {
    if (frame) frame.hidden = true;
    steadySince = null;
    layout = "";
  };
  surface.used = (u) => port?.postMessage({ used: u } satisfies ToFrame);
  surface.seen = (down) => {
    if (!seen || !frame || frame.hidden || steadySince === null) return false;
    if (where() !== steadyAt) {
      restart();
      return false;
    }
    const now = Date.now();
    return Math.min(down ?? now, now) - steadySince >= STEADY_MS;
  };
  surface.stop = () => {
    if (watching) win.cancelAnimationFrame(watching);
    watching = 0;
    drop();
    holder.remove();
  };
  return surface;
};

export function startSuggest(doc: Document, deps: SuggestDeps, mount: MountSurface = mountFrame): SuggestController {
  doc.getElementById(HOST_ID)?.remove();
  const host = doc.createElement("div");
  host.id = HOST_ID;
  const root = host.attachShadow({ mode: shadowMode() });
  const style = doc.createElement("style");
  style.textContent = HOST_CSS;
  const icons = doc.createElement("div");
  root.append(style, icons);
  (doc.body ?? doc.documentElement).append(host);

  let anchor: HTMLElement | null = null;
  let field: FieldDescriptor | null = null;
  let view: View | null = null;
  let token = 0;
  let frame = 0;
  let quiet = false; // our own focus() while opening from an icon
  let filling = false; // a pick is writing fields: each write focuses its field
  const closed = new WeakSet<Element>();
  /** The candidate's last click (its target) or Tab (its keydown), until the focus it causes arrives. */
  let gesture: { at: number; target: Element | null; tab?: KeyboardEvent } | null = null;
  /** The field the candidate last clicked or tabbed into: the only one where ArrowDown opens the list. */
  let entered: Element | null = null;

  const surface = mount(root, { act: (a) => onAction(a), resized: () => place() });
  const card = () => surface.element;

  /** Every pick, from a click or a key, and every action that writes or spends: only while the candidate can see the card. */
  const seen = (at: Point | null, down?: number) => surface.seen(down ?? null) && shownToCandidate(host, card(), at);

  const busy = () => Boolean(doc.getElementById(SESSION_HOST_ID)) || doc.documentElement.hasAttribute(FILLING_ATTR);

  function place() {
    const r = anchor?.getBoundingClientRect();
    if (!anchor || !r || !view) return;
    const win = doc.defaultView!;
    const el = card();
    const width = Math.min(Math.max(r.width, 320), 460, win.innerWidth - 16);
    el.style.width = `${width}px`;
    const left = Math.max(8, Math.min(r.left, win.innerWidth - width - 8));
    const height = el.offsetHeight || 160;
    const below = r.bottom + 6;
    el.style.left = `${left}px`;
    el.style.top = `${below + height > win.innerHeight - 8 && r.top - height - 6 > 8 ? r.top - height - 6 : below}px`;
  }

  function hide() {
    token++;
    view = null;
    field = null;
    anchor = null;
    surface.hide();
  }
  function close() {
    const was = anchor;
    if (anchor) closed.add(anchor);
    hide();
    // Focus that went into the frame (its search box) comes back to the field.
    if (was && doc.activeElement === host) refocus(was);
  }
  function refocus(target: HTMLElement) {
    quiet = true;
    target.focus?.({ preventScroll: true } as FocusOptions);
    quiet = false;
  }
  function set(v: View) {
    view = v;
    render();
  }

  /** The descriptor of a control, from a fresh scan of the page with the list's own tags. */
  function describe(target: HTMLElement): { f: FieldDescriptor; fields: FieldDescriptor[] } | null {
    const fields = extractFields(doc, SUGGEST_ATTR);
    const id = target.closest(`[${SUGGEST_ATTR}]`)?.getAttribute(SUGGEST_ATTR) ?? target.getAttribute(SUGGEST_ATTR);
    const f = fields.find((x) => x.id === id);
    return f ? { f, fields } : null;
  }

  async function openFor(target: HTMLElement, fromIcon: boolean) {
    if (busy()) return hide();
    const d = describe(target);
    if (!d) return hide();
    if (!fromIcon && (d.f.currentValue || closed.has(target))) return hide();
    hide();
    const mine = token;
    let list: EntryList | null = null;
    try {
      list = await deps.ask(d.f);
    } catch {
      list = null; // site turned off, rate-limited, or the extension was reloaded: stay quiet
    }
    if (mine !== token) return;
    anchor = target;
    field = d.f;
    if (list?.category === "draft") return set({ phase: "draftOffer" });
    if (list?.entries.length) return set({ phase: "list", list: list as Extract<View, { phase: "list" }>["list"], query: "", searching: false, menu: null, active: 0 });
    if (fromIcon) return set({ phase: "empty" });
    hide();
  }

  /** Fill from one entry: the whole block for addresses and names, else just this field. Only while the card is seen. */
  function pick(entry: Entry, category: string, at: Point | null, down?: number) {
    const target = anchor;
    if (!target || !seen(at, down)) return;
    const d = describe(target);
    if (!d) return;
    const block = category === "address" || category === "name" ? blockFields(doc, d.fields, d.f.id, category, SUGGEST_ATTR) : { value: d.f };
    const assignments: Assignment[] = [];
    const used: FieldDescriptor[] = [];
    for (const [part, f] of Object.entries(block)) {
      const v = entry.values[part] ?? (part === "full" ? entry.values.full : undefined);
      if (!v) continue;
      used.push(f);
      assignments.push({ fieldId: f.id, value: v, source: "rule", origin: entry.origin === "answer" ? "answer" : "cv" });
    }
    if (!assignments.length) return set({ phase: "error", message: "Nothing to fill here from this entry." });
    filling = true;
    void applyAssignments(doc, used, assignments, null, SUGGEST_ATTR).finally(() => {
      refocus(target); // back to the field the candidate was in
      filling = false;
    }).then((r) => {
      if (r.filled.length) surface.used({ label: d.f.label || d.f.placeholder, kind: entry.origin === "answer" ? "past answer" : category });
      if (anchor !== target) return;
      if (!r.filled.length) return set({ phase: "error", message: "These fields didn't take the values. Type them in yourself." });
      // What each field shows once filled: if it shows something else at undo, it is the candidate's.
      const written = r.filled.flatMap((id) => {
        const f = used.find((x) => x.id === id);
        const els = () => findElements(doc, id, SUGGEST_ATTR);
        return f && r.snapshots[id] ? [{ id, f, els, snap: r.snapshots[id], after: fieldState(f, els()) }] : [];
      });
      let undoing = false;
      const undo = async () => {
        if (undoing) return; // a second click while undo runs does nothing
        undoing = true;
        filling = true; // each field put back takes the focus: that isn't the candidate moving on
        const left = await undoInOrder(doc, written)
          .catch(() => written.map((w) => w.id))
          .finally(() => {
            // Back to the field the candidate was in, unless they have moved on to another meanwhile.
            const at = doc.activeElement;
            const ours = !at || at === doc.body || at === host || written.some((w) => w.els().some((e) => e === at || e.contains(at)));
            if (ours) refocus(target);
            filling = false;
            undoing = false;
          });
        if (anchor !== target) return;
        // Named one by one: what undo couldn't put back, and what the page changed meanwhile (never reverted).
        const notBack = [...new Set([...left, ...r.changed.map((c) => c.fieldId)])];
        const failed = notBack.map((id): FailedLine => {
          const f = used.find((x) => x.id === id);
          return { label: f?.label || null, text: undoFailedText(!!f && isList(f)) };
        });
        // Some put back: the headline says so above the ones that weren't.
        if (failed.length) set({ phase: "filled", value: left.length < written.length ? PARTLY_BACK : value, shown: left.length < written.length ? null : shown, undo, failed });
        else hide();
      };
      // What the extension wrote, in its own words; what the page shows instead, quoted as the page's.
      const one = r.filled.length === 1 ? r.shown[r.filled[0]] : undefined;
      const value = r.filled.length === 1 ? entry.title : `Filled ${r.filled.length} fields from "${entry.title}"`;
      const shown = one !== undefined && !same(one, entry.title) ? one : null;
      set({ phase: "filled", value, shown, undo: () => void undo() });
    });
  }

  function draft(f: FieldDescriptor, at: Point, down?: number) {
    if (!seen(at, down)) return;
    const mine = token;
    set({ phase: "drafting" });
    deps.draft(f).then(
      (d) => mine === token && set({ phase: "draft", text: d.answer }),
      (e: unknown) => mine === token && set({ phase: "error", message: e instanceof Error ? e.message : String(e) }),
    );
  }

  function fillAll(at: Point, down?: number) {
    if (!seen(at, down)) return;
    set({ phase: "busy" });
    void deps.fillAll().finally(hide);
  }

  function model(v: View, f: FieldDescriptor): CardModel {
    const label = f.label || f.placeholder || "";
    switch (v.phase) {
      case "list":
        return { phase: "list", category: v.list.category, entries: v.list.entries.map((e) => ({ id: e.id, title: e.title, subtitle: e.subtitle, origin: e.origin })), query: v.query, searching: v.searching, menu: v.menu, active: v.active };
      case "empty":
        return { phase: "empty", pageLabel: label };
      case "filled":
        return { phase: "filled", value: v.value, shown: v.shown, failed: v.failed };
      case "error":
        return { phase: "error", message: v.message, pageLabel: label };
      default:
        return v;
    }
  }

  function render() {
    if (!view || !field || !anchor) return;
    surface.show(model(view, field));
    place();
  }

  /** What the candidate did in the card. */
  function onAction(a: CardAction) {
    const v = view;
    const f = field;
    if (!v || !f) return;
    switch (a.a) {
      case "pick": {
        if (v.phase !== "list") return;
        const e = v.list.entries.find((x) => x.id === a.id);
        if (e) pick(e, v.list.category, a.at, a.down);
        return;
      }
      case "undo":
        if (v.phase === "filled" && !v.failed && seen(a.at, a.down)) v.undo();
        return;
      case "fillAll":
        return fillAll(a.at, a.down);
      case "draft":
        if (v.phase === "draftOffer" || v.phase === "draft") draft(f, a.at, a.down);
        return;
      case "insert": {
        if (v.phase !== "draft" || !seen(a.at, a.down)) return;
        const target = anchor;
        if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) setNativeValue(target, v.text);
        hide();
        if (target) refocus(target);
        return;
      }
      case "close":
        return close();
      case "settings":
        return deps.openSettings();
      case "search":
        if (v.phase === "list") set({ ...v, searching: !v.searching, query: "" });
        return;
      case "query":
        if (v.phase === "list") view = { ...v, query: a.q, active: 0 };
        return;
      case "menu":
        if (v.phase === "list") set({ ...v, menu: v.menu === a.id ? null : a.id });
        return;
      case "key":
        return key(a.key);
    }
  }

  /** Arrows, Enter and Escape, from the field or from the frame's search box. */
  function key(k: string): boolean {
    if (!view || filling) return false; // keys sent while fields are written or put back aren't the candidate's
    if (k === "Escape") return close(), true;
    if (view.phase !== "list") return false;
    const v = view;
    const shown = shownEntries(v.list.entries, v.query);
    if (!shown.length) return false;
    if (k === "ArrowDown" || k === "ArrowUp") {
      const n = shown.length;
      set({ ...v, active: (v.active + (k === "ArrowDown" ? 1 : n - 1)) % n });
      return true;
    }
    if (k === "Enter") {
      const e = v.list.entries.find((x) => x.id === shown[Math.min(v.active, shown.length - 1)].id)!;
      pick(e, v.list.category, null);
      return true;
    }
    return false;
  }

  // ---- In-field icons -------------------------------------------------------------------
  function drawIcons() {
    if (busy()) return icons.replaceChildren();
    const fields = extractFields(doc, ICON_ATTR).filter((f) => ["text", "email", "tel", "url"].includes(f.kind) && fieldCategory(f).category !== "other");
    const out: HTMLElement[] = [];
    for (const f of fields.slice(0, MAX_ICONS)) {
      const target = findElements(doc, f.id, ICON_ATTR)[0];
      if (!target || !isVisible(target)) continue;
      const b = doc.createElement("button");
      b.className = "icon";
      b.type = "button";
      b.textContent = "A";
      b.setAttribute("aria-label", `Application Filler: saved details for ${f.label || f.placeholder || "this field"}`);
      b.addEventListener(
        "click",
        userOnly((e: Event) => {
          e.stopPropagation();
          entered = target;
          refocus(target);
          void openFor(target, true);
        }),
      );
      b.tabIndex = -1; // the field stays the keyboard stop; Tab onto it opens the list
      const r = target.getBoundingClientRect();
      if (r.width || r.height) {
        b.style.left = `${r.right - 26}px`;
        b.style.top = `${r.top + (r.height - 20) / 2}px`;
      } else b.style.display = "none";
      out.push(b);
    }
    icons.replaceChildren(...out);
  }
  let iconTimer = 0;
  const scheduleIcons = () => {
    const win = doc.defaultView;
    if (!win) return;
    win.clearTimeout(iconTimer);
    iconTimer = win.setTimeout(drawIcons, 300);
  };
  const reflow = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      place();
      drawIcons();
    });
  };
  const observer = new (doc.defaultView!.MutationObserver)((records) => {
    if (records.every((r) => host.contains(r.target) || r.target === host)) return;
    scheduleIcons();
  });
  observer.observe(doc.body ?? doc.documentElement, { childList: true, subtree: true });
  drawIcons();

  // ---- Events ---------------------------------------------------------------------------
  const inCard = (e: Event) => e.composedPath().includes(host);
  const FIELD = 'input,textarea,select,[role="combobox"]';

  /**
   * Whether the candidate's last gesture brought the focus to `target`: a click on it (or its
   * label), or a Tab the browser carried out itself. A Tab counts only when the page didn't
   * cancel it, the focus arrives after the key's handlers have all run (a script's focus() from
   * inside them is the page's), straight from the element Tab left, onto the next stop in tab order.
   */
  function gestureOnto(target: HTMLElement, from: EventTarget | null): boolean {
    const g = gesture;
    gesture = null; // one gesture opens at most one list
    if (!g || Date.now() - g.at > GESTURE_MS) return false;
    if (g.tab) {
      const k = g.tab;
      const left = k.target as Element | null;
      if (!left || k.eventPhase !== Event.NONE || k.defaultPrevented) return false;
      const wasNowhere = left === doc.body || left === doc.documentElement;
      return (wasNowhere ? from === null : from === left) && nextTabStop(doc, left, k.shiftKey) === target;
    }
    if (g.target === null) return false;
    const t = g.target;
    const label = t.closest?.("label") as HTMLLabelElement | null;
    // Something around the field counts only when it holds no other field (a widget's own wrapper, not the form).
    const wrapper = t.contains(target) && Array.from(t.querySelectorAll(FIELD)).every((x) => x === target || x.contains(target) || target.contains(x));
    return t === target || target.contains(t) || wrapper || label?.control === target;
  }

  const onPointer = userOnly((e: Event) => {
    if (inCard(e)) return;
    gesture = { at: Date.now(), target: e.composedPath()[0] as Element };
  });

  const onFocus = userOnly((e: FocusEvent) => {
    if (inCard(e) || quiet || filling) return;
    const target = e.target as HTMLElement | null;
    // A focus with no click or Tab of the candidate's behind it (a page's own focus()) opens nothing.
    const theirs = !!target && gestureOnto(target, e.relatedTarget);
    entered = theirs ? target : null;
    if (!target?.matches?.(FIELD) || !theirs) return hide();
    void openFor(target, false);
  });

  // Keep focus in the field while the candidate uses the icons.
  const keepFocus = (e: Event) => {
    if (inCard(e)) e.preventDefault();
  };
  const onKey = userOnly((e: KeyboardEvent) => {
    if (e.key === "Tab") gesture = { at: Date.now(), target: null, tab: e };
    const target = e.target as HTMLElement | null;
    // ArrowDown in a blank field the candidate clicked or tabbed into opens its list, as Chrome's own autofill does.
    if (!view && e.key === "ArrowDown" && !filling && target && target === entered && target.matches?.(FIELD) && !inCard(e)) {
      closed.delete(target);
      void openFor(target, false);
      return;
    }
    if (!view || filling) return;
    if (e.key === "Escape") return void close();
    if (view.phase !== "list" || (e.target !== anchor && !inCard(e))) return;
    if (["ArrowDown", "ArrowUp", "Enter"].includes(e.key) && key(e.key)) {
      e.preventDefault();
      if (e.key === "Enter") e.stopPropagation();
    }
  });
  // Typing in the field means the candidate is answering it themselves.
  const onInput = (e: Event) => {
    if (!filling && e.target === anchor && view?.phase === "list" && !view.searching) hide();
  };
  doc.addEventListener("pointerdown", onPointer, true);
  doc.addEventListener("mousedown", onPointer, true);
  doc.addEventListener("focusin", onFocus, true);
  doc.addEventListener("mousedown", keepFocus, true);
  doc.addEventListener("keydown", onKey, true);
  doc.addEventListener("input", onInput, true);
  doc.defaultView?.addEventListener("scroll", reflow, true);
  doc.defaultView?.addEventListener("resize", reflow);

  return {
    stop() {
      hide();
      observer.disconnect();
      doc.defaultView?.clearTimeout(iconTimer);
      doc.removeEventListener("pointerdown", onPointer, true);
      doc.removeEventListener("mousedown", onPointer, true);
      doc.removeEventListener("focusin", onFocus, true);
      doc.removeEventListener("mousedown", keepFocus, true);
      doc.removeEventListener("keydown", onKey, true);
      doc.removeEventListener("input", onInput, true);
      doc.defaultView?.removeEventListener("scroll", reflow, true);
      doc.defaultView?.removeEventListener("resize", reflow);
      surface.stop();
      host.remove();
    },
  };
}
