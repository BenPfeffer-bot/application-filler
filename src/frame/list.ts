/**
 * The field list's frame: an extension page the content script embeds in its card. It shows
 * the saved entries the content script hands over its private port and sends back what the
 * candidate does. Clicks that change the page count only while Chrome reports the frame as
 * fully visible (IntersectionObserver v2: not transparent, filtered, transformed or covered),
 * so a page can't hide the list and steer a click onto it. A click counts only when it was pressed
 * and released on the same row or button; it carries the press's time, so the content script can
 * tell whether the card had been in view long enough before it (STEADY_MS). Enter or Space is a press
 * too, on a button the candidate's own Tab put the focus on since the frame last had the focus: when
 * the frame loses the focus it drops it, so a page that focuses the frame again lands on nothing.
 *
 * The frame takes its port only with the nonce of its own URL's fragment (set by the content
 * script, unreadable to the page) and never writes to its parent.
 */
import { CARD_CSS } from "../ui/inline.ts";
import { FRAME_PORT, type FromFrame, type ToFrame } from "./protocol.ts";
import { LIST_CSS, renderView, type CardAction } from "./view.ts";

const FRAME_CSS = `
html, body { margin: 0; padding: 0; background: transparent; color-scheme: normal; }
.card { position: static; animation: none; box-shadow: none; width: auto; }
`;

const style = document.createElement("style");
style.textContent = CARD_CSS.replace(":host { all: initial; }", "") + LIST_CSS + FRAME_CSS;
document.head.append(style);
const card = document.querySelector<HTMLElement>(".card")!;

/** Actions that write to the page or spend quota: refused unless the frame can be seen. */
const GUARDED = new Set<CardAction["a"]>(["pick", "undo", "fillAll", "draft", "insert"]);
let visible = false;
let port: MessagePort | null = null;
const post = (m: FromFrame) => port?.postMessage(m);
try {
  const io = new IntersectionObserver((records) => {
    records.forEach((r) => (visible = (r as IntersectionObserverEntry & { isVisible?: boolean }).isVisible === true));
    post({ seen: visible }); // keys typed in the page's field are gated on this by the content script
  }, {
    trackVisibility: true,
    delay: 100,
  } as IntersectionObserverInit);
  io.observe(card);
} catch {
  visible = false; // no visibility tracking: nothing that writes to the page goes through
}

/** The row or button a trusted press, and the click it ends in, landed on. */
const control = (t: EventTarget | null) => (t instanceof Element ? t.closest('[role="option"], button') : null);
/** `key`: pressed with Enter or Space, so the click has no point of its own. */
let press: { on: Element | null; at: number; key: boolean } | null = null;
let clicked: Element | null = null;
/** The button the candidate's own Tab (or Shift+Tab) put the focus on since the frame last had the focus. */
let tabbed: Element | null = null;
document.addEventListener("pointerdown", (e) => (press = e.isTrusted ? { on: control(e.target), at: Date.now(), key: false } : null), true);
document.addEventListener("click", (e) => (clicked = e.isTrusted ? control(e.target) : null), true);
// A Tab's keyup comes to where its focus landed, in the frame or from the page into it.
document.addEventListener("keyup", (e) => e.isTrusted && e.key === "Tab" && (tabbed = control(e.target)), true);
document.addEventListener(
  "keydown",
  (e) => {
    // A held key repeats its keydown: only the first one is a press. Space clicks at keyup, but it was pressed now.
    if ((e.key !== "Enter" && e.key !== " ") || e.repeat) return;
    const on = control(e.target);
    press = e.isTrusted && on && on === tabbed ? { on, at: Date.now(), key: true } : null;
  },
  true,
);
// The page can focus the frame again (iframe.focus()) while the candidate types elsewhere: it finds nothing focused.
addEventListener("blur", () => {
  tabbed = null;
  press = null;
  (document.activeElement as HTMLElement | null)?.blur?.();
});
/** Where a pointer click on it would land: a key's click carries no point. */
const centre = (el: Element) => {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
};

const act = (a: CardAction) => {
  const p = press;
  const c = clicked;
  press = null;
  clicked = null;
  if (GUARDED.has(a.a) && !visible) return;
  if ("at" in a) {
    // A click: pressed and released on this same row or button, and stamped with when it was pressed.
    if (!p || !c || p.on !== c) return;
    a = { ...a, at: p.key ? centre(c) : a.at, down: p.at };
  }
  post({ act: a });
};
const real = (e: Event) => e.isTrusted;

/** Set by the content script that made this frame; the page can't read it. */
const nonce = location.hash.slice(1);
addEventListener("message", (e: MessageEvent) => {
  if (port || !/^[0-9a-f]{32}$/.test(nonce) || e.source !== parent || e.data?.type !== FRAME_PORT || e.data.nonce !== nonce || !e.ports[0]) return;
  port = e.ports[0];
  post({ seen: visible });
  port.onmessage = (m: MessageEvent<ToFrame>) => {
    const d = m.data;
    if ("show" in d) renderView(card, d.show, act, real);
    else if ("used" in d) void chrome.runtime.sendMessage({ type: "af:listUsed", label: String(d.used.label).slice(0, 200), kind: String(d.used.kind).slice(0, 40) }).catch(() => undefined);
  };
});

// The candidate's field keeps the focus: only the search box and a draft take it.
document.addEventListener("mousedown", (e) => {
  if (!(e.target as Element).closest?.("input,.draft")) e.preventDefault();
});
document.addEventListener("keydown", (e) => {
  if (e.isTrusted && e.key === "Escape" && !(e.target as Element).closest?.("input")) act({ a: "key", key: "Escape" });
});
new ResizeObserver(() => post({ height: Math.ceil(document.documentElement.getBoundingClientRect().height) })).observe(document.documentElement);

