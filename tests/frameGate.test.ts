// Security fix wave 2 (re-review N2): a click or key on the list counts only once the card has
// been seen, unmoved and unchanged, for STEADY_MS before it. Driven through the production
// surface (mountFrame) with a stand-in for the frame's end of the port. The real-browser cases
// (the double-click lure) are in tests/browser/security.browser.ts.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Entry } from "../src/core/vault.ts";
import { undoInOrder } from "../src/core/review.ts";
import { STEADY_MS, startSuggest, type SuggestController } from "../src/ui/suggestCard.ts";
import { chromeStub } from "./chromeStub.ts";
import { setBody } from "./helpers.ts";
import { seenByDefault } from "./suggestSurface.ts";

seenByDefault(document);

let ctl: SuggestController | null = null;
afterEach(async () => {
  ctl?.stop();
  ctl = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  await undoInOrder(document, []);
});

const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => {
  for (let i = 0; i < 4; i++) await tick();
};
const entry = (title: string): Entry => ({ id: title, title, subtitle: "", origin: "cv", values: { value: title } });
const em = () => document.getElementById("em") as HTMLInputElement;
const key = (k: string) => em().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));

/** The list open on the email field, with the frame's end of the port in hand. `now` is the clock the content script reads. */
async function open() {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(1_000_000);
  chromeStub();
  setBody(`<form><label for="em">Email</label><input id="em" type="email"></form>`);
  ctl = startSuggest(document, { ask: async () => ({ category: "email", entries: [entry("ada@example.com"), entry("ada.work@example.com")] }), fillAll: async () => undefined, draft: async () => ({ answer: "" }), openSettings() {} });
  em().dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  em().dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
  const root = document.getElementById("application-filler-suggest")!.shadowRoot!;
  await vi.waitFor(() => expect(root.querySelector("iframe")).not.toBeNull());
  const frame = root.querySelector("iframe")!;
  const post = vi.spyOn(frame.contentWindow!, "postMessage");
  frame.dispatchEvent(new Event("load"));
  // Before the nonce handshake (N3) the port came only after the frame's hello: say it, so these tests reach their own checks there too.
  if (!post.mock.calls.length) window.dispatchEvent(new MessageEvent("message", { data: { type: "application-filler:frame-hello" }, origin: `chrome-extension://${chrome.runtime.id}`, source: frame.contentWindow }));
  expect(post).toHaveBeenCalledTimes(1);
  const port = ((post.mock.calls[0] as unknown[])[2] as MessagePort[])[0];
  const got: unknown[] = [];
  port.onmessage = (m) => got.push(m.data);
  const say = async (m: unknown) => {
    port.postMessage(m);
    await settle();
  };
  await say({ seen: true }); // Chrome reports the frame visible: the clock starts here
  const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
  const picks = () => got.filter((m) => (m as { used?: unknown }).used).length;
  return { frame, say, later, got, picks, t0: Date.now() };
}

describe("a pick counts only after the card has been seen steadily for STEADY_MS (N2)", () => {
  it("is 500 ms", () => {
    expect(STEADY_MS).toBe(500);
  });

  it("an early Enter does nothing and keeps the list open; Enter after 500 ms fills once", async () => {
    const f = await open();
    f.later(STEADY_MS - 100);
    key("Enter");
    await settle();
    expect(em().value).toBe("");
    expect(f.frame.hidden).toBe(false);
    f.later(150);
    key("Enter");
    await vi.waitFor(() => expect(em().value).toBe("ada@example.com"));
    await settle();
    expect(f.picks()).toBe(1);
  });

  it("a click pressed before 500 ms does nothing, even if released after; one pressed after counts", async () => {
    const f = await open();
    const at = { x: 10, y: 10 };
    f.later(STEADY_MS + 300);
    await f.say({ act: { a: "pick", id: "ada.work@example.com", at, down: f.t0 + 80 } }); // pressed 80 ms in: the double-click lure
    expect(em().value).toBe("");
    await f.say({ act: { a: "pick", id: "ada.work@example.com", at } }); // no press time: not the frame's click
    expect(em().value).toBe("");
    await f.say({ act: { a: "pick", id: "ada.work@example.com", at, down: f.t0 + STEADY_MS + 10 } });
    await vi.waitFor(() => expect(em().value).toBe("ada.work@example.com"));
  });

  it("restarts when the frame stops being seen", async () => {
    const f = await open();
    f.later(STEADY_MS + 100);
    await f.say({ seen: false });
    await f.say({ seen: true });
    key("Enter");
    await settle();
    expect(em().value).toBe("");
    f.later(STEADY_MS + 1);
    key("Enter");
    await vi.waitFor(() => expect(em().value).toBe("ada@example.com"));
  });

  it("restarts when the card moves", async () => {
    const f = await open();
    f.later(STEADY_MS + 100);
    f.frame.getBoundingClientRect = () => ({ left: 40, top: 300, right: 400, bottom: 460, width: 360, height: 160, x: 40, y: 300, toJSON() {} }) as DOMRect;
    key("Enter");
    await settle();
    expect(em().value).toBe("");
    f.later(STEADY_MS + 1);
    key("Enter");
    await vi.waitFor(() => expect(em().value).toBe("ada@example.com"));
  });

  it("an arrow moving the active row doesn't restart it", async () => {
    const f = await open();
    f.later(STEADY_MS + 100);
    key("ArrowDown"); // same layout: the time seen still counts
    key("Enter");
    await vi.waitFor(() => expect(em().value).toBe("ada.work@example.com"));
  });

  it("restarts when the card is redrawn (a search box now sits above the rows)", async () => {
    const f = await open();
    f.later(STEADY_MS + 100);
    await f.say({ act: { a: "search" } });
    key("Enter");
    await settle();
    expect(em().value).toBe("");
    f.later(STEADY_MS + 1);
    key("Enter");
    await vi.waitFor(() => expect(em().value).toBe("ada@example.com"));
  });

  it("counts nothing until Chrome first reports the frame seen", async () => {
    const f = await open();
    await f.say({ seen: false });
    f.later(5000);
    key("Enter");
    await settle();
    expect(em().value).toBe("");
  });
});
