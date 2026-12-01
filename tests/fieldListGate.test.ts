// Security fix wave 2 (task-security-fix2.md, re-review N1): every pick, from a key or a click,
// passes the same visibility gate; the style check refuses whatever repaints the card; a Tab
// counts only when the browser itself moved the focus onto the next stop; ArrowDown opens only
// in a field the candidate clicked or tabbed into. The real-browser cases are in
// tests/browser/security.browser.ts.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Entry, EntryList } from "../src/core/vault.ts";
import { undoInOrder } from "../src/core/review.ts";
import { nextTabStop, startSuggest, type MountSurface, type SuggestController } from "../src/ui/suggestCard.ts";
import { setBody } from "./helpers.ts";
import { mountInline, seenByDefault } from "./suggestSurface.ts";

seenByDefault(document);

let ctl: SuggestController | null = null;
afterEach(async () => {
  ctl?.stop();
  ctl = null;
  seenByDefault(document);
  document.body.style.cssText = "";
  await undoInOrder(document, []);
});

const tick = () => new Promise((r) => setTimeout(r, 0));
const root = () => document.getElementById("application-filler-suggest")?.shadowRoot ?? null;
const card = () => root()?.querySelector<HTMLElement>(".card") ?? null;
const rows = () => Array.from(card()?.querySelectorAll<HTMLElement>("[role=option]") ?? []).filter((r) => !r.hidden);
const visibleCard = () => (card() && !card()!.hidden ? card() : null);
const $ = (id: string) => document.getElementById(id) as HTMLInputElement;
const entry = (title: string, values: Record<string, string>): Entry => ({ id: title, title, subtitle: "", origin: "cv", values });
const lists = (label: string): EntryList | null =>
  /name/i.test(label) ? { category: "name", entries: [entry("Ada Lovelace", { first: "Ada", middle: "", last: "Lovelace", full: "Ada Lovelace" })] } : /email/i.test(label) ? { category: "email", entries: [entry("ada@example.com", { value: "ada@example.com" }), entry("ada.work@example.com", { value: "ada.work@example.com" })] } : null;

function form() {
  setBody(`<form><label for="fn">First name</label><input id="fn"><label for="ln">Last name</label><input id="ln">
    <span><input type="radio" name="r" id="r1" value="1"><input type="radio" name="r" id="r2" value="2"></span>
    <label for="em">Email</label><input id="em" type="email"><button type="button" id="go">Continue</button></form>`);
}

/** `seen` stands for the frame's IntersectionObserver v2 report. */
function start(seen: () => boolean = () => true) {
  const ask = vi.fn(async (f: { label: string }) => lists(f.label));
  const mount: MountSurface = (r, events) => ({ ...mountInline(r, events), seen });
  ctl = startSuggest(document, { ask, fillAll: vi.fn(async () => undefined), draft: vi.fn(async () => ({ answer: "" })), openSettings: vi.fn() }, mount);
  return ask;
}

async function click(el: HTMLElement) {
  el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, composed: true }));
  el.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
  await tick();
  await tick();
}
const key = (el: HTMLElement, k: string, init: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init });
  el.dispatchEvent(e);
  return e;
};
/** What the browser does once a Tab's keydown is done and not cancelled: focus moves from `from` to `to`. */
const tabFocus = (from: HTMLElement | null, to: HTMLElement) => to.dispatchEvent(new FocusEvent("focusin", { bubbles: true, relatedTarget: from }));
const settle = async () => {
  await tick();
  await tick();
};

describe("Tab counts only when the browser moved the focus to the next stop (N1)", () => {
  it("the page's focus() from inside the Tab's keydown opens nothing (the probe's redirect)", async () => {
    form();
    const ask = start();
    $("fn").addEventListener("keydown", (e) => {
      if (e.key !== "Tab") return;
      e.preventDefault();
      tabFocus($("fn"), $("ln")); // addr.focus() in the page's handler
    });
    key($("fn"), "Tab");
    await settle();
    expect(ask).not.toHaveBeenCalled();
  });

  it("focus() inside the keydown counts for nothing even when the page cancels the Tab only afterwards", async () => {
    form();
    const ask = start();
    $("fn").addEventListener("keydown", (e) => {
      if (e.key !== "Tab") return;
      tabFocus($("fn"), $("ln"));
      e.preventDefault();
    });
    key($("fn"), "Tab");
    await settle();
    expect(ask).not.toHaveBeenCalled();
  });

  it("a cancelled Tab followed later by a focus() opens nothing", async () => {
    form();
    const ask = start();
    $("fn").addEventListener("keydown", (e) => e.key === "Tab" && e.preventDefault());
    key($("fn"), "Tab");
    tabFocus($("fn"), $("ln")); // setTimeout(() => ln.focus())
    await settle();
    expect(ask).not.toHaveBeenCalled();
  });

  it("a focus that doesn't come straight from the field Tab left opens nothing", async () => {
    form();
    const ask = start();
    key($("fn"), "Tab");
    tabFocus($("go"), $("ln")); // the page bounced the focus through another element first
    await settle();
    expect(ask).not.toHaveBeenCalled();
  });

  it("a focus past the next stop opens nothing: Tab from First name leads to Last name, not Email", async () => {
    form();
    const ask = start();
    key($("fn"), "Tab");
    tabFocus($("fn"), $("em"));
    await settle();
    expect(ask).not.toHaveBeenCalled();
  });

  it("the browser's own Tab and Shift+Tab onto the next field open its list", async () => {
    form();
    const ask = start();
    key($("fn"), "Tab");
    tabFocus($("fn"), $("ln"));
    await vi.waitFor(() => expect(visibleCard()?.textContent).toContain("Ada Lovelace"));
    key($("ln"), "Escape");
    key($("ln"), "Tab", { shiftKey: true });
    tabFocus($("ln"), $("fn"));
    await vi.waitFor(() => expect(ask).toHaveBeenCalledTimes(2));
    expect(visibleCard()?.textContent).toContain("Ada Lovelace");
  });

  it("knows the tab order: positive tabindex first, one stop per radio group, nothing hidden or disabled", () => {
    setBody(`<input id="a"><input id="h" type="hidden"><input id="d" disabled><input id="x" style="display:none">
      <input type="radio" name="g" id="g1"><input type="radio" name="g" id="g2" checked><input type="radio" name="g" id="g3">
      <a id="noref">x</a><input id="b"><input id="p" tabindex="2"><input id="q" tabindex="1">`);
    expect(nextTabStop(document, $("a"), false)?.id).toBe("g2");
    expect(nextTabStop(document, $("g2"), false)?.id).toBe("b");
    expect(nextTabStop(document, $("b"), true)?.id).toBe("g2");
    expect(nextTabStop(document, $("q"), false)?.id).toBe("p");
    expect(nextTabStop(document, $("p"), false)?.id).toBe("a");
    expect(nextTabStop(document, document.body, false)?.id).toBe("q");
    expect(nextTabStop(document, $("x"), false)).toBeNull(); // not a stop: nothing is natural from there
  });
});

describe("ArrowDown opens the list only where the candidate clicked or tabbed in (N1)", () => {
  it("not in a field a script focused", async () => {
    form();
    const ask = start();
    $("em").dispatchEvent(new FocusEvent("focusin", { bubbles: true })); // the page's em.focus()
    key($("em"), "ArrowDown");
    await settle();
    expect(ask).not.toHaveBeenCalled();
  });

  it("not in a field the page moved the focus to after the candidate's click elsewhere", async () => {
    form();
    const ask = start();
    await click($("fn"));
    key($("fn"), "Escape");
    $("em").dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    key($("em"), "ArrowDown");
    await settle();
    expect(ask).toHaveBeenCalledTimes(1); // the click's own opening only
  });

  it("in the field the candidate clicked into, after closing its list", async () => {
    form();
    const ask = start();
    await click($("em"));
    key($("em"), "Escape");
    key($("em"), "ArrowDown");
    await vi.waitFor(() => expect(rows()).toHaveLength(2));
    expect(ask).toHaveBeenCalledTimes(2);
  });
});

describe("a key picks only while the frame reports the card seen (N1)", () => {
  it("Enter picks nothing while the frame says it isn't seen, and picks once it is", async () => {
    form();
    let seen = false;
    start(() => seen);
    await click($("em"));
    key($("em"), "ArrowDown");
    key($("em"), "Enter");
    await settle();
    expect($("em").value).toBe("");
    rows()[1].click(); // the frame's own gate already refuses such clicks; this one is refused here too
    await settle();
    expect($("em").value).toBe("");
    seen = true;
    key($("em"), "Enter");
    await vi.waitFor(() => expect($("em").value).toBe("ada.work@example.com"));
  });

  it("Enter needs the whole card on top: a corner covered by something else picks nothing", async () => {
    form();
    start();
    await click($("em"));
    const other = document.createElement("div");
    document.body.append(other);
    let calls = 0;
    (document as unknown as { elementsFromPoint: () => Element[] }).elementsFromPoint = () => (calls++ === 2 ? [other] : [document.getElementById("application-filler-suggest")!]);
    key($("em"), "Enter");
    await settle();
    expect($("em").value).toBe("");
    expect(calls).toBeGreaterThanOrEqual(3);
  });
});

describe("the style check refuses whatever repaints the card (N1)", () => {
  const REPAINTS = [
    "transform: scale(0.02)",
    "transform: rotate(180deg)",
    "transform: translate3d(0, 0, -400px)",
    "transform: matrix(0.02, 0, 0, 0.02, 0, 0)",
    "scale: 0.02",
    "rotate: 1deg",
    "zoom: 0.05",
    "mix-blend-mode: lighten",
    "mask-image: linear-gradient(transparent, transparent)",
    "clip-path: inset(0 0 99% 0)",
    "backdrop-filter: blur(4px)",
    "filter: contrast(0)",
    "offset-path: path('M 0 0 L 10 10')",
  ];
  for (const where of ["host", "ancestor"] as const) {
    it(`a click and Enter pick nothing while the list's ${where} is repainted`, async () => {
      form();
      start();
      await click($("em"));
      const el = where === "host" ? document.getElementById("application-filler-suggest")! : document.body;
      for (const css of REPAINTS) {
        el.style.cssText = css;
        rows()[1].click();
        key($("em"), "Enter");
        await settle();
        expect($("em").value, css).toBe("");
      }
      el.style.cssText = "";
    });
  }

  it("a plain move (translate) still picks", async () => {
    form();
    start();
    await click($("em"));
    document.body.style.cssText = "transform: translate(10px, 4px)";
    rows()[1].click();
    await vi.waitFor(() => expect($("em").value).toBe("ada.work@example.com"));
  });
});
