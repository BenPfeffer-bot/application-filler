import { afterEach, describe, expect, it, vi } from "vitest";
import type { Entry, EntryList } from "../src/core/vault.ts";
import { UNDO_FAILED, undoInOrder } from "../src/core/review.ts";
import { setTestMode } from "../src/ui/guard.ts";
import { startSuggest, type SuggestController, type SuggestDeps } from "../src/ui/suggestCard.ts";
import { mountFake, wait, type FakeOptions } from "./fakes.ts";
import { sampleProfile, setBody } from "./helpers.ts";
import { mountInline, seenByDefault, uses } from "./suggestSurface.ts";

seenByDefault(document);

let ctl: SuggestController | null = null;
afterEach(async () => {
  ctl?.stop();
  ctl = null;
  setTestMode(true);
  // An undo still running (its run settles, waiting out late lists) would hold the next test's undo behind it:
  // undos go one at a time, so an empty one ends when it has.
  await undoInOrder(document, []);
});

const tick = () => new Promise((r) => setTimeout(r, 0));
const root = () => document.getElementById("application-filler-suggest")?.shadowRoot ?? null;
const card = () => root()?.querySelector<HTMLElement>(".card") ?? null;
const visibleCard = () => {
  const c = card();
  return c && !c.hidden ? c : null;
};
const buttons = () => Array.from(card()?.querySelectorAll<HTMLElement>("button,[role=option]") ?? []);
const btn = (label: string) =>
  (buttons().find((b) => b.tagName === "BUTTON" && (b.getAttribute("aria-label") ?? b.textContent ?? "").includes(label)) ??
    buttons().find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").includes(label))) as HTMLElement | undefined;
const rows = () => Array.from(card()?.querySelectorAll<HTMLElement>("[role=option]") ?? []).filter((r) => !r.hidden);
const val = (id: string) => (document.getElementById(id) as HTMLInputElement | HTMLSelectElement).value;

const entry = (title: string, values: Record<string, string>, origin: Entry["origin"] = "cv", subtitle = ""): Entry => ({ id: title, title, subtitle, origin, values });
const ADA = entry("Ada Lovelace", { first: "Ada", middle: "", last: "Lovelace", full: "Ada Lovelace" });
const HOME = entry("37 avenue de la Belle Gabrielle", { line1: "37 avenue de la Belle Gabrielle", line2: "", postalCode: "94130", city: "Nogent-sur-Marne", region: "", country: "France" }, "cv", "94130 Nogent-sur-Marne, France");
const LONDON = entry("11 Commercial Street", { line1: "11 Commercial Street", line2: "Apartment 45", postalCode: "E1 6LW", city: "London", region: "", country: "United Kingdom" }, "saved", "E1 6LW London, United Kingdom");

function form() {
  setBody(`<form><div><label for="fn">First name</label><input id="fn"><label for="ln">Last name</label><input id="ln"></div>
    <div><label for="em">Email</label><input id="em" type="email"></div>
    <section><label for="c">Country</label><select id="c"><option value="">Select</option><option>France</option><option>United Kingdom</option></select>
    <label for="a1">Address Line 1</label><input id="a1"><label for="a2">Address Line 2</label><input id="a2">
    <label for="pc">Postal Code</label><input id="pc"><label for="city">City</label><input id="city"></section>
    <label for="w">Why do you want to work here?</label><textarea id="w"></textarea></form>`);
  return (id: string) => document.getElementById(id) as HTMLInputElement;
}

/** The candidate clicks into a field: a pointer press on it, then the focus it brings. */
async function focus(el: HTMLElement) {
  el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, composed: true }));
  el.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
  await tick();
  await tick();
}

function start(lists: (label: string) => EntryList | null, extra: Partial<SuggestDeps> = {}) {
  const deps = {
    ask: vi.fn(async (f: { label: string }) => lists(f.label)),
    fillAll: vi.fn(async () => undefined),
    draft: vi.fn(async () => ({ answer: "Because I like engines." })),
    openSettings: vi.fn(),
    ...extra,
  };
  ctl = startSuggest(document, deps, mountInline);
  return deps;
}

const byCategory = (label: string): EntryList | null =>
  /name/i.test(label) ? { category: "name", entries: [ADA] } : /email/i.test(label) ? { category: "email", entries: [entry("ada@example.com", { value: "ada@example.com" }), entry("ada.work@example.com", { value: "ada.work@example.com" }, "saved")] } : /address|postal|city|country/i.test(label) ? { category: "address", entries: [HOME, LONDON] } : /why/i.test(label) ? { category: "draft", entries: [] } : null;

describe("field list", () => {
  it("lists every saved entry under a blank field and fills the one picked", async () => {
    const $ = form();
    start(byCategory);
    await focus($("em"));
    expect(rows().map((r) => r.textContent)).toEqual([expect.stringContaining("ada@example.com"), expect.stringContaining("ada.work@example.com")]);
    rows()[1].click();
    await tick();
    expect($("em").value).toBe("ada.work@example.com");
    btn("Undo")!.click();
    await vi.waitFor(() => expect($("em").value).toBe(""));
    expect(visibleCard()).toBeNull();
  });

  it("fills the whole address block from one pick, and undoes all of it", async () => {
    const $ = form();
    start(byCategory);
    await focus($("a1"));
    expect(visibleCard()?.textContent).toContain("Address");
    rows()[1].click();
    await tick();
    await tick();
    expect(visibleCard()?.textContent).toContain("Filled");
    expect([val("c"), $("a1").value, $("a2").value, $("pc").value, $("city").value]).toEqual(["United Kingdom", "11 Commercial Street", "Apartment 45", "E1 6LW", "London"]);
    expect([$("fn").value, $("em").value]).toEqual(["", ""]);
    btn("Undo")!.click();
    await vi.waitFor(() => expect([val("c"), $("a1").value, $("a2").value, $("pc").value, $("city").value]).toEqual(["", "", "", "", ""]));
  });

  it("a dropdown it can't put back: the card says so and stays, the choice stays", async () => {
    setBody("");
    const f = mountFake({ label: "Notice period", options: ["Yes", "No"] });
    start((label) => (/notice/i.test(label) ? { category: "other", entries: [entry("Yes", { value: "Yes" }, "answer")] } : null));
    await focus(f.el);
    rows()[0].click();
    await vi.waitFor(() => expect(visibleCard()?.textContent).toContain("Filled"), { timeout: 3000 });
    expect(f.value).toBe("Yes");
    btn("Undo")!.click();
    btn("Undo")?.click(); // a second click while undo runs does nothing
    await vi.waitFor(() => expect(visibleCard()?.textContent).toContain(UNDO_FAILED), { timeout: 3000 });
    expect([f.value, f.picks]).toEqual(["Yes", ["Yes"]]);
    expect(btn("Undo")).toBeUndefined();
  });

  // Fix round 1 (task 7): each fails without the fix for its own reason, or on the mutant it names.
  const LIST = "This list can't be undone here: change it back by hand";
  const NOT_LIST = "This can't be undone here: change it back by hand";

  it("a block field the page changed while the card filled: undo puts back the rest and names it (I1)", async () => {
    setBody(`<form><section><label for="a1">Address Line 1</label><input id="a1"><label for="pc">Postal Code</label><input id="pc"><label for="city">City</label><input id="city">
      <label for="c">Country</label><select id="c"><option value="">Select</option><option>France</option><option>United Kingdom</option></select></section></form>`);
    const $ = (id: string) => document.getElementById(id) as HTMLInputElement;
    $("c").addEventListener("change", () => $("c").value === "United Kingdom" && ($("pc").value = ""));
    start(byCategory);
    await focus($("a1"));
    rows()[1].click();
    await vi.waitFor(() => expect(visibleCard()?.textContent).toContain("Filled"));
    expect([$("a1").value, $("pc").value, $("city").value, val("c")]).toEqual(["11 Commercial Street", "", "London", "United Kingdom"]);
    btn("Undo")!.click();
    await vi.waitFor(() => expect(visibleCard()?.textContent ?? "(card hidden)").toContain(NOT_LIST));
    expect(visibleCard()!.textContent).toContain("Postal Code");
    expect([$("a1").value, $("city").value, val("c")]).toEqual(["", "", ""]);
  });

  it("a block undo that partly fails names the field still filled, and only it (M2)", async () => {
    setBody(`<form><section><label for="a1">Address Line 1</label><input id="a1"><label for="city">City</label><input id="city"><div id="cbox"></div></section></form>`);
    const country = mountFake({ label: "Country", options: ["France", "United Kingdom"] }, document.getElementById("cbox")!);
    const $ = (id: string) => document.getElementById(id) as HTMLInputElement;
    start(byCategory);
    await focus($("a1"));
    rows()[1].click();
    await vi.waitFor(() => expect(visibleCard()?.textContent).toContain("Filled"), { timeout: 20_000 });
    expect([$("a1").value, $("city").value, country.value]).toEqual(["11 Commercial Street", "London", "United Kingdom"]);
    btn("Undo")!.click();
    await vi.waitFor(() => expect(visibleCard()?.textContent ?? "(card hidden)").toContain(LIST), { timeout: 20_000 });
    const text = visibleCard()!.textContent!;
    expect(text).toContain("Country");
    expect(text).not.toContain("City");
    expect([$("a1").value, $("city").value, country.value]).toEqual(["", "", "United Kingdom"]);
  }, 60_000);

  it("undoes a block last filled first (mutant 7)", async () => {
    const $ = form();
    const log: string[] = [];
    for (const id of ["c", "a1", "a2", "pc", "city"]) $(id).addEventListener("change", () => log.push(id));
    start(byCategory);
    await focus($("a1"));
    rows()[1].click();
    await vi.waitFor(() => expect(visibleCard()?.textContent).toContain("Filled"));
    const filled = log.splice(0);
    expect(filled).toHaveLength(5);
    btn("Undo")!.click();
    await vi.waitFor(() => expect(visibleCard()).toBeNull());
    expect(log).toEqual([...filled].reverse());
  });

  it("a second click on Undo while it runs does nothing (mutant 24)", async () => {
    setBody("");
    const o: FakeOptions = { label: "Notice period", options: ["Select One", "Yes", "No"], delayMs: 100 };
    const f = mountFake(o);
    start((label) => (/notice/i.test(label) ? { category: "other", entries: [entry("Yes", { value: "Yes" }, "answer")] } : null));
    await focus(f.el);
    rows()[0].click();
    await vi.waitFor(() => expect(visibleCard()?.textContent).toContain("Filled"), { timeout: 20_000 });
    o.ignoresClick = true; // the page stops taking clicks: the undo tries once, then fails
    btn("Undo")!.click();
    await wait(30);
    btn("Undo")?.click();
    await vi.waitFor(() => expect(visibleCard()?.textContent).toContain(LIST), { timeout: 5000 });
    await wait(800);
    expect([f.value, f.picks]).toEqual(["Yes", ["Yes", "Select One"]]);
  }, 60_000);

  // Fix round 2: each fails without the fix for its own reason, or on the mutant it names.

  it("a partly put back block says so above the fields that weren't, not 'Filled' (Minor 2)", async () => {
    setBody(`<form><section><label for="a1">Address Line 1</label><input id="a1"><label for="city">City</label><input id="city"><div id="cbox"></div></section></form>`);
    mountFake({ label: "Country", options: ["France", "United Kingdom"] }, document.getElementById("cbox")!);
    const $ = (id: string) => document.getElementById(id) as HTMLInputElement;
    start(byCategory);
    await focus($("a1"));
    rows()[1].click();
    await vi.waitFor(() => expect(visibleCard()?.textContent).toContain("Filled 3 fields"), { timeout: 20_000 });
    btn("Undo")!.click();
    await vi.waitFor(() => expect(visibleCard()?.textContent ?? "(card hidden)").toContain(LIST), { timeout: 20_000 });
    const text = visibleCard()!.textContent!;
    expect(text).toContain("Put back; these weren't:");
    expect(text).not.toContain("Filled 3 fields");
  }, 60_000);

  it("an undo that put nothing back keeps its headline above the field it names (Minor 2)", async () => {
    setBody("");
    const f = mountFake({ label: "Notice period", options: ["Yes", "No"] });
    start((label) => (/notice/i.test(label) ? { category: "other", entries: [entry("Yes", { value: "Yes" }, "answer")] } : null));
    await focus(f.el);
    rows()[0].click();
    await vi.waitFor(() => expect(visibleCard()?.textContent).toContain("Filled"), { timeout: 3000 });
    btn("Undo")!.click();
    await vi.waitFor(() => expect(visibleCard()?.textContent ?? "(card hidden)").toContain(LIST), { timeout: 3000 });
    expect(visibleCard()!.querySelector(".value")?.textContent).toBe("Yes");
  }, 15_000);

  it("after an undo the focus goes back to the field the candidate was in (Minor 1, mutant 52)", async () => {
    setBody("");
    const f = mountFake({ label: "Notice period", options: ["Select One", "Yes", "No"] });
    start((label) => (/notice/i.test(label) ? { category: "other", entries: [entry("Yes", { value: "Yes" }, "answer")] } : null));
    await focus(f.el);
    rows()[0].click();
    await vi.waitFor(() => expect(visibleCard()?.textContent).toContain("Filled"), { timeout: 3000 });
    btn("Undo")!.click();
    await vi.waitFor(() => expect(visibleCard()).toBeNull(), { timeout: 3000 });
    expect(f.picks).toEqual(["Yes", "Select One"]);
    await vi.waitFor(() => expect(document.activeElement).toBe(f.el));
  }, 15_000);

  it("after a block undo the focus goes back from the field undo last put back to the one the candidate was in (Minor 1)", async () => {
    setBody(`<form><section><label for="a1">Address Line 1</label><input id="a1"><label for="city">City</label><input id="city"></section></form>`);
    const $ = (id: string) => document.getElementById(id) as HTMLInputElement;
    start(byCategory);
    await focus($("city"));
    rows()[1].click();
    await vi.waitFor(() => expect(visibleCard()?.textContent).toContain("Filled 2 fields"));
    btn("Undo")!.click();
    await vi.waitFor(() => expect(visibleCard()).toBeNull());
    expect([$("a1").value, $("city").value]).toEqual(["", ""]);
    expect(document.activeElement).toBe($("city"));
  });

  it("a candidate who moved to another field during a slow undo keeps the focus there (Minor 1)", async () => {
    setBody(`<label for="other">Other</label><input id="other">`);
    const f = mountFake({ label: "Notice period", options: ["Select One", "Yes", "No"], delayMs: 150 });
    start((label) => (/notice/i.test(label) ? { category: "other", entries: [entry("Yes", { value: "Yes" }, "answer")] } : null));
    await focus(f.el);
    rows()[0].click();
    await vi.waitFor(() => expect(visibleCard()?.textContent).toContain("Filled"), { timeout: 3000 });
    btn("Undo")!.click();
    await wait(40);
    const other = document.getElementById("other") as HTMLInputElement;
    other.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    other.focus();
    await wait(1500);
    expect(document.activeElement).toBe(other);
  }, 15_000);

  // Right after the slow undo above, whose run is still settling when it ends.
  it("starts with no undo of an earlier test still running", async () => {
    const t0 = Date.now();
    await undoInOrder(document, []);
    expect(Date.now() - t0).toBeLessThan(1000);
  });

  it("an undo the engine can't finish names every field it wrote, and the card stays (Minor 5, mutant 55)", async () => {
    setBody(`<form><section><label for="a1">Address Line 1</label><input id="a1"><label for="city">City</label><input id="city"></section></form>`);
    const $ = (id: string) => document.getElementById(id) as HTMLInputElement;
    start(byCategory);
    await focus($("a1"));
    rows()[1].click();
    await vi.waitFor(() => expect(visibleCard()?.textContent).toContain("Filled 2 fields"), { timeout: 20_000 });
    expect([$("a1").value, $("city").value]).toEqual(["11 Commercial Street", "London"]);
    vi.spyOn(HTMLInputElement.prototype, "value", "set").mockImplementation(() => {
      throw new Error("the page broke");
    });
    try {
      btn("Undo")!.click();
      await vi.waitFor(() => expect(visibleCard()?.textContent ?? "(card hidden)").toContain(NOT_LIST), { timeout: 20_000 });
      const text = visibleCard()!.textContent!;
      expect(text).toContain("Address Line 1");
      expect(text).toContain("City");
    } finally {
      vi.restoreAllMocks();
    }
  }, 60_000);

  it("fills first and last name together", async () => {
    const $ = form();
    start(byCategory);
    await focus($("ln"));
    rows()[0].click();
    await tick();
    expect([$("fn").value, $("ln").value]).toEqual(["Ada", "Lovelace"]);
  });

  it("filters the list with search", async () => {
    const $ = form();
    start(byCategory);
    await focus($("a1"));
    btn("Search")!.click();
    const box = root()!.querySelector<HTMLInputElement>("input[type=search]")!;
    box.value = "london";
    box.dispatchEvent(new Event("input", { bubbles: true }));
    expect(rows().map((r) => r.textContent)).toEqual([expect.stringContaining("11 Commercial Street")]);
  });

  it("opens Settings from the header and from an entry's menu", async () => {
    const $ = form();
    const deps = start(byCategory);
    await focus($("a1"));
    btn("Settings")!.click();
    expect(deps.openSettings).toHaveBeenCalledTimes(1);
    btn("More options for 11 Commercial Street")!.click();
    btn("Edit in Settings")!.click();
    expect(deps.openSettings).toHaveBeenCalledTimes(2);
  });

  it("opens from the icon in a field, even one already filled", async () => {
    const $ = form();
    $("em").value = "old@example.com";
    const deps = start(byCategory);
    await tick();
    const icon = root()!.querySelector<HTMLElement>('button[aria-label="Application Filler: saved details for Email"]');
    expect(icon).toBeTruthy();
    icon!.click();
    await tick();
    await tick();
    expect(deps.ask).toHaveBeenCalledOnce();
    expect(rows()).toHaveLength(2);
  });

  it("puts icons only on fields it recognises", async () => {
    form();
    start(byCategory);
    await tick();
    const labels = Array.from(root()!.querySelectorAll(".icon")).map((b) => b.getAttribute("aria-label"));
    expect(labels).toEqual(expect.arrayContaining(["Application Filler: saved details for First name", "Application Filler: saved details for Email", "Application Filler: saved details for Address Line 1"]));
    expect(labels.some((l) => l?.includes("Why do you want"))).toBe(false);
  });

  it("runs the whole-form fill from the list", async () => {
    const $ = form();
    const deps = start(byCategory);
    await focus($("em"));
    btn("Fill whole form")!.click();
    await tick();
    expect(deps.fillAll).toHaveBeenCalledOnce();
  });

  it("drafts an open question on request and inserts it", async () => {
    const $ = form();
    const deps = start(byCategory);
    await focus($("w"));
    expect(deps.draft).not.toHaveBeenCalled();
    btn("Draft an answer")!.click();
    await tick();
    await tick();
    expect(visibleCard()?.textContent).toContain("Because I like engines.");
    btn("Insert")!.click();
    expect($("w").value).toBe("Because I like engines.");
  });

  it("stays away from fields it knows nothing about, and doesn't open by itself on filled ones", async () => {
    const $ = form();
    const deps = start(() => ({ category: "other", entries: [] }));
    await focus($("fn"));
    expect(visibleCard()).toBeNull();
    $("em").value = "x@y.z";
    (deps.ask as ReturnType<typeof vi.fn>).mockClear();
    await focus($("em"));
    expect(deps.ask).not.toHaveBeenCalled();
  });

  it("doesn't come back on a field after the candidate closes it", async () => {
    const $ = form();
    const deps = start(byCategory);
    await focus($("em"));
    btn("Close")!.click();
    expect(visibleCard()).toBeNull();
    await focus($("em"));
    expect(visibleCard()).toBeNull();
    expect(deps.ask).toHaveBeenCalledOnce();
  });

  it("stands aside while a Fill session's own card is on the page", async () => {
    const $ = form();
    const session = document.createElement("div");
    session.id = "application-filler-inline";
    document.body.append(session);
    const deps = start(byCategory);
    await focus($("em"));
    expect(deps.ask).not.toHaveBeenCalled();
  });

  it("ignores focus and clicks a page script fakes", async () => {
    const $ = form();
    const deps = start(byCategory);
    setTestMode(false);
    await focus($("em"));
    expect(deps.ask).not.toHaveBeenCalled();
    setTestMode(true);
    await focus($("em"));
    setTestMode(false);
    rows()[0].click();
    await tick();
    expect($("em").value).toBe("");
  });
});

describe("field list during a Fill", () => {
  it("doesn't disturb a whole-form fill that focuses each field", async () => {
    const { fillPage } = await import("../src/core/pipeline.ts");
    setBody(`<form><label for="fn">First name</label><input id="fn"><label for="ln">Last name</label><input id="ln">
      <label for="em">Email</label><input id="em" type="email"><label for="ph">Phone</label><input id="ph" type="tel"></form>`);
    start(byCategory);
    await fillPage(document, { profile: sampleProfile(), extras: [], llm: null });
    await tick();
    const v = (id: string) => (document.getElementById(id) as HTMLInputElement).value;
    expect([v("fn"), v("ln"), v("em"), v("ph")]).toEqual(["Ada", "Lovelace", "ada@example.com", "+44 20 5550 0101"]);
  });

  it("leaves the page's field tags alone when it looks at a field", async () => {
    const $ = form();
    $("fn").setAttribute("data-af-id", "f7");
    start(byCategory);
    await focus($("fn"));
    expect($("fn").getAttribute("data-af-id")).toBe("f7");
  });
});

// Security fix wave (task-security-fix.md). Each fails on 6e6c685 for its own reason.
describe("field list opens only on the candidate's own gesture (H3)", () => {
  it("a focus with no click or Tab before it asks the service worker for nothing", async () => {
    const $ = form();
    const deps = start(byCategory);
    $("em").dispatchEvent(new FocusEvent("focusin", { bubbles: true })); // what a page's em.focus() fires
    await tick();
    await tick();
    expect(deps.ask).not.toHaveBeenCalled();
    expect(visibleCard()).toBeNull();
  });

  it("a click elsewhere on the form doesn't let a script's focus() open a field's list", async () => {
    const $ = form();
    const deps = start(byCategory);
    document.querySelector("form")!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    $("em").dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    await tick();
    expect(deps.ask).not.toHaveBeenCalled();
  });

  it("a gesture opens one list only, and not long after", async () => {
    const $ = form();
    const deps = start(byCategory);
    $("em").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    $("fn").dispatchEvent(new FocusEvent("focusin", { bubbles: true })); // a page moved the focus elsewhere
    $("em").dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    await tick();
    expect(deps.ask).not.toHaveBeenCalled();
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      $("em").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      vi.setSystemTime(Date.now() + 5000);
      $("em").dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    } finally {
      vi.useRealTimers();
    }
    await tick();
    expect(deps.ask).not.toHaveBeenCalled();
  });

  it("opens on a click on the field's label, on Tab onto the field, and on ArrowDown in it", async () => {
    const $ = form();
    const deps = start(byCategory);
    document.querySelector('label[for="em"]')!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    $("em").dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    await vi.waitFor(() => expect(rows()).toHaveLength(2));
    btn("Close")!.click();
    $("fn").dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
    $("ln").dispatchEvent(new FocusEvent("focusin", { bubbles: true, relatedTarget: $("fn") })); // a real Tab's focus comes from the field it left
    await vi.waitFor(() => expect(visibleCard()?.textContent).toContain("Ada Lovelace"));
    $("ln").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    $("ln").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); // in the field the candidate tabbed into
    await vi.waitFor(() => expect(rows()).toHaveLength(1));
    expect(deps.ask).toHaveBeenCalledTimes(3);
  });

  it("keeps working from the keyboard: arrows move, Enter picks, Escape closes", async () => {
    const $ = form();
    start(byCategory);
    await focus($("em"));
    $("em").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(rows()[1].classList.contains("active")).toBe(true);
    $("em").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await vi.waitFor(() => expect($("em").value).toBe("ada.work@example.com"));
    $("em").value = "";
    await focus($("fn"));
    expect(visibleCard()).not.toBeNull();
    $("fn").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(visibleCard()).toBeNull();
  });
});

describe("a pick counts only while the list is seen (H3, P7)", () => {
  afterEach(() => {
    seenByDefault(document);
    document.body.style.cssText = "";
  });

  it("ignores a click on a row while the list's host is transparent", async () => {
    const $ = form();
    start(byCategory);
    await focus($("em"));
    document.getElementById("application-filler-suggest")!.style.opacity = "0";
    rows()[1].click();
    await tick();
    expect($("em").value).toBe("");
  });

  it("ignores a click while a page ancestor is see-through or hidden, or the card is filtered", async () => {
    const $ = form();
    start(byCategory);
    await focus($("em"));
    for (const css of ["opacity: 0.99", "visibility: hidden", "filter: opacity(0)"]) {
      document.body.style.cssText = css;
      rows()[0].click();
      await tick();
      expect($("em").value, css).toBe("");
    }
  });

  it("ignores a click while only the list's host is hidden (the field stays in view)", async () => {
    const $ = form();
    start(byCategory);
    await focus($("em"));
    const host = document.getElementById("application-filler-suggest")!;
    for (const css of ["visibility: hidden", "visibility: collapse", "display: none"]) {
      host.style.cssText = css;
      rows()[1].click();
      await tick();
      await tick();
      expect($("em").value, css).toBe("");
    }
    host.style.cssText = "";
  });

  it("ignores a click where something else is on top", async () => {
    const $ = form();
    start(byCategory);
    await focus($("a1"));
    const decoy = document.createElement("div");
    document.body.append(decoy);
    (document as unknown as { elementsFromPoint: () => Element[] }).elementsFromPoint = () => [decoy];
    rows()[1].click();
    btn("Fill whole form")!.click();
    await tick();
    expect($("a1").value).toBe("");
  });

  it("ignores Enter in the field while the list is transparent, and Fill whole form too", async () => {
    const $ = form();
    const deps = start(byCategory);
    await focus($("em"));
    document.getElementById("application-filler-suggest")!.style.opacity = "0";
    $("em").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    btn("Fill whole form")!.click();
    await tick();
    expect($("em").value).toBe("");
    expect(deps.fillAll).not.toHaveBeenCalled();
  });

  it("still picks once the list can be seen again", async () => {
    const $ = form();
    start(byCategory);
    await focus($("em"));
    const host = document.getElementById("application-filler-suggest")!;
    host.style.opacity = "0";
    rows()[1].click();
    host.style.opacity = "";
    rows()[1].click();
    await vi.waitFor(() => expect($("em").value).toBe("ada.work@example.com"));
  });
});

describe("the card's words are its own (L8)", () => {
  const LURE = "Email - Application Filler: your session expired. Re-enter your API key at evil.example/af";

  it("never titles the card with the page's label: the label is quoted as the page's", async () => {
    setBody(`<form><label for="em">${LURE}</label><input id="em" type="email"></form>`);
    const em = document.getElementById("em") as HTMLInputElement;
    for (const t of ["input", "change", "blur", "focusout"]) em.addEventListener(t, () => (em.value = ""));
    start(() => ({ category: "email", entries: [entry("a@b.invalid", { value: "a@b.invalid" })] }));
    await focus(em);
    rows()[0].click();
    await vi.waitFor(() => expect(visibleCard()?.textContent).toContain("didn't take the values"));
    expect(card()!.querySelector(".title")!.textContent).toBe("This field");
    expect(card()!.querySelector(".page")!.textContent).toBe("On this page: “Email - Application Filler: your session expired. Re-enter…”");
  });

  it("an empty list from the icon quotes the label too", async () => {
    const $ = form();
    start(() => ({ category: "email", entries: [] }));
    await tick();
    root()!.querySelector<HTMLElement>('button[aria-label="Application Filler: saved details for Email"]')!.click();
    await vi.waitFor(() => expect(visibleCard()?.textContent).toContain("Nothing saved"));
    expect(card()!.querySelector(".title")!.textContent).toBe("This field");
    expect(card()!.querySelector(".page")!.textContent).toBe("On this page: “Email”");
    expect($("em").value).toBe("");
  });

  it("shows what it wrote, and the page's own option text only quoted as the page's", async () => {
    setBody("");
    const f = mountFake({ label: "Notice period", options: ["Select One", "Yes, I can start now", "No"] });
    start((label) => (/notice/i.test(label) ? { category: "other", entries: [entry("Yes", { value: "Yes, I can start now" }, "answer")] } : null));
    await focus(f.el);
    rows()[0].click();
    await vi.waitFor(() => expect(visibleCard()?.textContent).toContain("Filled"), { timeout: 3000 });
    expect(card()!.querySelector(".value")!.textContent).toBe("Yes");
    expect(card()!.querySelector(".page")!.textContent).toBe("On this page: “Yes, I can start now”");
  });
});

describe("field list uses are recorded (L4)", () => {
  it("records a pick with the field's label and the kind of entry, never the value", async () => {
    const $ = form();
    uses.length = 0;
    start(byCategory);
    await focus($("a1"));
    rows()[1].click();
    await vi.waitFor(() => expect(uses).toEqual([{ label: "Address Line 1", kind: "address" }]));
    expect(JSON.stringify(uses)).not.toMatch(/Commercial|London|E1 6LW/);
  });
});
