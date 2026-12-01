/**
 * The field list's frame: an extension page the content script embeds in its card. It shows
 * the saved entries the content script hands over its private port and sends back what the
 * candidate does. Clicks that change the page count only while Chrome reports the frame as
 * fully visible (IntersectionObserver v2: not transparent, filtered, transformed or covered),
 * so a page can't hide the list and steer a click onto it. A click counts only when it was pressed
 * and released on the same row or button; it carries the press's time, so the content script can
 * tell whether the card had been in view long enough before it (STEADY_MS).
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
let press: { on: Element | null; at: number } | null = null;
let clicked: Element | null = null;
document.addEventListener("pointerdown", (e) => (press = e.isTrusted ? { on: control(e.target), at: Date.now() } : null), true);
document.addEventListener("click", (e) => (clicked = e.isTrusted ? control(e.target) : null), true);

const act = (a: CardAction) => {
  if (GUARDED.has(a.a) && !visible) return;
  if ("at" in a) {
    // A click: pressed and released on this same row or button, and stamped with when it was pressed.
    const p = press;
    const c = clicked;
    press = null;
    clicked = null;
    if (!p || !c || p.on !== c) return;
    a = { ...a, down: p.at };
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

