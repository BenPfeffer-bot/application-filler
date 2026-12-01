// Enter and Space on the field list's buttons (src/frame/list.ts, the extension frame's own script):
// a key press counts like a pointer press, on a button the candidate's own Tab put the focus on,
// with the same guards (visible, same control, stamped with the press's time). Browsers make the
// candidate's keys trusted; jsdom never does, so these tests mark their events trusted through
// jsdom's own internals. The production script has no test switch for it. The real-browser cases
// are in tests/browser/security.browser.ts.
import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FRAME_PORT } from "../src/frame/protocol.ts";
import type { CardModel } from "../src/frame/view.ts";

const req = createRequire(import.meta.url);
const idl = req(req.resolve("jsdom").replace(/api\.js$/, "generated/idl/utils.js")) as { implForWrapper(o: object): { isTrusted: boolean; _dispatch(e: unknown): boolean } };
/** Dispatches `e` as the browser does the person's own input (dispatchEvent always makes it untrusted): jsdom-only, test-only. */
const fire = (target: EventTarget, e: Event) => {
  const impl = idl.implForWrapper(e);
  impl.isTrusted = true;
  idl.implForWrapper(target)._dispatch(impl);
};

const NONCE = "0123456789abcdef0123456789abcdef";
const T0 = 2_000_000;
let observers: ((records: unknown[]) => void)[] = [];
const see = (isVisible: boolean) => observers.forEach((cb) => cb([{ isVisible }]));
const flush = () => new Promise((r) => setTimeout(r, 5));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
  observers = [];
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(cb: (records: unknown[]) => void) {
        observers.push(cb);
      }
      observe() {}
    },
  );
  vi.stubGlobal("ResizeObserver", class { observe() {} });
  vi.stubGlobal("chrome", { runtime: { sendMessage: async () => undefined } });
  location.hash = NONCE;
  document.head.replaceChildren();
  document.body.innerHTML = `<div class="card" role="dialog"></div>`;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetModules();
});

/** Loads the frame's script, hands it its port, draws `model`; `acts` collects what it sends back. */
async function frame(model: CardModel = { phase: "filled", value: "ada@example.com", shown: null }) {
  await import("../src/frame/list.ts");
  const ch = new MessageChannel();
  const got: { act?: { a: string; at?: { x: number; y: number }; down?: number } }[] = [];
  ch.port1.onmessage = (m) => got.push(m.data);
  window.dispatchEvent(new MessageEvent("message", { data: { type: FRAME_PORT, nonce: NONCE }, source: window, ports: [ch.port2] }));
  ch.port1.postMessage({ show: model });
  see(true);
  await vi.waitFor(() => expect(document.querySelector(".card button")).not.toBeNull());
  const btn = (text: string) => Array.from(document.querySelectorAll<HTMLButtonElement>(".card button")).find((b) => b.textContent === text)!;
  const acts = async () => {
    await flush();
    return got.filter((m) => m.act).map((m) => m.act!);
  };
  return { btn, acts };
}

const key = (el: Element, type: "keydown" | "keyup", k: string, init: KeyboardEventInit = {}, real = true) => {
  const e = new KeyboardEvent(type, { key: k, bubbles: true, cancelable: true, ...init });
  if (real) fire(el, e);
  else el.dispatchEvent(e);
};
/** The candidate's Tab landing on `el`: the browser moves the focus at keydown, the keyup comes to `el`. */
const tab = (el: HTMLElement) => {
  el.focus();
  key(el, "keyup", "Tab");
};
/** The click the browser makes of Enter (at keydown) or Space (at keyup): no pointer, no point. */
const click = (el: Element) => fire(el, new MouseEvent("click", { bubbles: true, cancelable: true, detail: 0 }));
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);

describe("Enter and Space on a button the candidate tabbed to act like a click", () => {
  it("Enter on Fill whole form posts the action stamped with the keydown's time, at the button's centre", async () => {
    const f = await frame();
    const fill = f.btn("Fill whole form");
    fill.getBoundingClientRect = () => ({ left: 100, top: 40, width: 120, height: 30, right: 220, bottom: 70, x: 100, y: 40, toJSON() {} }) as DOMRect;
    tab(fill);
    later(700);
    const t = Date.now();
    key(fill, "keydown", "Enter");
    later(30);
    click(fill);
    expect(await f.acts()).toEqual([{ a: "fillAll", at: { x: 160, y: 55 }, down: t }]);
  });

  it("Space likewise: stamped at keydown, though its click comes at keyup", async () => {
    const f = await frame();
    const undo = f.btn("Undo");
    tab(undo);
    const t = Date.now();
    key(undo, "keydown", " ");
    later(250);
    key(undo, "keyup", " ");
    click(undo);
    expect(await f.acts()).toEqual([{ a: "undo", at: { x: 0, y: 0 }, down: t }]);
  });

  it("a held key's repeated keydowns count for nothing", async () => {
    const f = await frame();
    const fill = f.btn("Fill whole form");
    tab(fill);
    key(fill, "keydown", "Enter");
    click(fill);
    later(500);
    key(fill, "keydown", "Enter", { repeat: true });
    click(fill);
    key(fill, "keydown", " ", { repeat: true });
    click(fill);
    expect((await f.acts()).length).toBe(1);
  });

  it("a keydown the page makes counts for nothing", async () => {
    const f = await frame();
    const fill = f.btn("Fill whole form");
    tab(fill);
    key(fill, "keydown", "Enter", {}, false);
    click(fill);
    expect(await f.acts()).toEqual([]);
  });

  it("a key on one button and the click on another: nothing", async () => {
    const f = await frame();
    const undo = f.btn("Undo");
    const fill = f.btn("Fill whole form");
    tab(undo);
    key(undo, "keydown", "Enter");
    click(fill);
    expect(await f.acts()).toEqual([]);
  });

  it("a key on a button the candidate didn't tab to: nothing", async () => {
    const f = await frame();
    const undo = f.btn("Undo");
    const fill = f.btn("Fill whole form");
    fill.focus(); // focused without the candidate's Tab
    key(fill, "keydown", "Enter");
    click(fill);
    tab(undo); // tabbed to another one
    fill.focus();
    key(fill, "keydown", " ");
    key(fill, "keyup", " ");
    click(fill);
    expect(await f.acts()).toEqual([]);
  });

  it("after the frame loses the focus, its button is dropped and needs a new Tab", async () => {
    const f = await frame();
    const fill = f.btn("Fill whole form");
    tab(fill);
    window.dispatchEvent(new FocusEvent("blur"));
    expect(document.activeElement).toBe(document.body);
    // The page focuses the frame again; even with the button focused once more, its Enter is not the candidate's.
    window.dispatchEvent(new FocusEvent("focus"));
    fill.focus();
    key(fill, "keydown", "Enter");
    click(fill);
    expect(await f.acts()).toEqual([]);
    tab(fill); // the candidate's own Tab: counts again
    const t = Date.now();
    key(fill, "keydown", "Enter");
    click(fill);
    expect(await f.acts()).toEqual([{ a: "fillAll", at: { x: 0, y: 0 }, down: t }]);
  });

  it("a Tab whose focus the page turned onto the frame (iframe.focus() in its keydown) arms nothing", async () => {
    const f = await frame();
    const fill = f.btn("Fill whole form");
    tab(fill); // armed earlier
    window.dispatchEvent(new FocusEvent("blur")); // the candidate goes back to the page
    // The page takes the candidate's next Tab and focuses the frame: its keyup comes to the frame's body.
    window.dispatchEvent(new FocusEvent("focus"));
    expect(document.activeElement).toBe(document.body);
    key(document.body, "keyup", "Tab");
    key(document.body, "keydown", "Enter");
    fill.focus(); // even if a button were focused after it, without a Tab of its own
    key(fill, "keydown", "Enter");
    click(fill);
    expect(await f.acts()).toEqual([]);
  });

  it("a Tab keyup landing off any button clears the armed one", async () => {
    const f = await frame();
    const fill = f.btn("Fill whole form");
    tab(fill);
    key(document.body, "keyup", "Tab");
    key(fill, "keydown", "Enter");
    click(fill);
    expect(await f.acts()).toEqual([]);
  });

  it("while Chrome reports the frame not visible: nothing", async () => {
    const f = await frame();
    const fill = f.btn("Fill whole form");
    tab(fill);
    see(false);
    key(fill, "keydown", "Enter");
    click(fill);
    see(true); // the press was used up on the refused click: a click alone after it doesn't count
    click(fill);
    expect(await f.acts()).toEqual([]);
  });

  it("a press while not visible is used up there, and a later key press still works", async () => {
    const f = await frame();
    const fill = f.btn("Fill whole form");
    tab(fill);
    see(false);
    key(fill, "keydown", "Enter");
    click(fill);
    see(true);
    const t = Date.now();
    key(fill, "keydown", "Enter");
    click(fill);
    expect(await f.acts()).toEqual([{ a: "fillAll", at: { x: 0, y: 0 }, down: t }]);
  });

  it("a pointer press and release on the same button still counts, at the click's point", async () => {
    const f = await frame();
    const fill = f.btn("Fill whole form");
    const t = Date.now();
    fire(fill, new PointerEvent("pointerdown", { bubbles: true }));
    later(80);
    fire(fill, new MouseEvent("click", { bubbles: true, clientX: 12, clientY: 7, detail: 1 }));
    expect(await f.acts()).toEqual([{ a: "fillAll", at: { x: 12, y: 7 }, down: t }]);
  });

  it("a row's ⋯ menu and × still answer Enter on them", async () => {
    const f = await frame({ phase: "list", category: "email", entries: [{ id: "e1", title: "ada@example.com", subtitle: "", origin: "cv" }], query: "", searching: false, menu: null, active: 0 });
    const more = f.btn("⋯");
    tab(more);
    key(more, "keydown", "Enter");
    click(more);
    const close = f.btn("×");
    tab(close);
    key(close, "keydown", "Enter");
    click(close);
    expect(await f.acts()).toEqual([{ a: "menu", id: "e1" }, { a: "close" }]);
  });
});
