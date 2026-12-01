// The choices fixtures are rebuilt from captures of real application forms: nothing that
// identifies a session, a person or a bank's tracking may have come along. The widgets keep
// their own state, as the recorded ones do.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { answersFor } from "../bench/choices-check.ts";
import type { ControlState } from "../bench/choices-entry.ts";
import { FAMILIES, FILES, FORMS, find, key, load, openList, opener, option, options, page, press, read, snapshot, state, type } from "./choices-driver.ts";

/** Each pattern with a sample it must catch, so a pattern that never matches is noticed. */
const FORBIDDEN: Array<{ what: string; re: RegExp; sample: string }> = [
  { what: "remote script", re: /<script\b[^>]*\bsrc\s*=\s*["']?\s*(https?:)?\/\//i, sample: '<script async src="https://cdn.example/x.js">' },
  { what: "any web address", re: /(https?:)?\/\/(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)+/i, sample: '<a href="https://portal.example.com/apply">' },
  { what: "token by name", re: /\b(csrf|xsrf|bearer|api[-_]?key|access[-_]?token|auth[-_]?token|id[-_]?token|session[-_]?id|jsessionid|nonce)\w*/i, sample: "CSRFToken=7a413d71953e382c" },
  { what: "JSON web token", re: /\beyJ[\w-]{10,}/, sample: "eyJhbGciOiJIUzI1NiJ9" },
  { what: "long hexadecimal id", re: /\b[0-9a-f]{16,}\b/i, sample: "54c5b6971ffb4bf0b116fe7651ec789a" },
  { what: "UUID", re: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i, sample: "5df796de-0e3c-4aff-b711-1b7af4e850f4" },
  { what: "long opaque string", re: /\b(?=[\w+/]*\d)(?=[\w+/]*[a-z])(?=[\w+/]*[A-Z])[\w+/]{32,}={0,2}/, sample: "Zm9vYmFyYmF6cXV4MTIzNDU2Nzg5MEFCQ0RFRg==" },
  { what: "e-mail address", re: /[\w.+-]+@[\w-]+\.[a-z]{2,}/i, sample: "someone@example.com" },
  { what: "cookie", re: /\b(document\.cookie|set-cookie|PLAY_SESSION|wday_vps_cookie|wd-browser-id|BIGipServer\w*|OptanonConsent|ASP\.NET_SessionId|AWSALB\w*|__cf_bm|cf_clearance|_gcl_au|_fbp)\b/i, sample: "BIGipServerpool=123.20480" },
  { what: "tracking id", re: /\b(GTM-[A-Z0-9]{4,}|UA-\d{4,}-\d+|G-[A-Z0-9]{8,}|AW-\d{6,}|AMCV?_|s_vi\b|_gid\b|_ga\b|NREUM|AdobeOrg|utm_\w+|fbclid|gclid)/, sample: "GTM-K3X9QZ" },
  { what: "recaptcha key", re: /\b6L[\w-]{38}\b/, sample: "6L" + "c".repeat(38) },
  { what: "bank name", re: /\b(hsbc|nomura|mizuho|mediobanca|unicredit|rothschild|barclays|santander|lloyds|natwest|bnp|paribas|jpmorgan|goldman|morgan stanley|deutsche|ing bank|bbva|ubs)/i, sample: "https://mediobanca.example" },
];

describe("choices fixtures hold nothing private", () => {
  it.each(FORBIDDEN)("the pattern for $what catches its sample", ({ re, sample }) => {
    expect(re.test(sample)).toBe(true);
  });

  it("scans a page for every family", () => {
    expect(FILES).toEqual(expect.arrayContaining(FAMILIES.map(page)));
  });

  for (const file of FILES) {
    it(`${file.slice(FORMS.length + 1)} is clean`, () => {
      const text = read(file);
      expect(text).not.toBe("");
      expect(FORBIDDEN.filter(({ re }) => re.test(text)).map(({ what, re }) => `${what}: ${re.exec(text)![0]}`)).toEqual([]);
    });
  }
});

describe("choices fixtures", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    document.body.innerHTML = "";
  });

  it.each(FAMILIES)("%s holds ten blank dropdowns sharing Yes/No lists", (family) => {
    load(family);
    const ten = Object.values(state()).filter((c) => c.yesNo);
    expect(ten).toHaveLength(10);
    expect(new Set(ten.map((c) => c.label)).size).toBe(10);
    expect(ten.map((c) => [c.value, c.shown, c.search].join(""))).toEqual(Array(10).fill(""));
  });

  /** Places of the right answer in each question's list, as the page shows it. */
  function rightPlaces(family: string) {
    load(family);
    const answers = answersFor(snapshot());
    return snapshot().map((c, onPage) => ({ c, onPage })).filter(({ c }) => c.yesNo).map(({ c, onPage }) => {
      const labels = openList(c.key).map((o) => o.textContent!.trim());
      expect([...labels].sort()).toEqual(["No", "Yes"]);
      press(document.body);
      return { answer: answers[c.key], place: labels.indexOf(answers[c.key]), onPage };
    });
  }

  it.each(FAMILIES)("%s: no rule of position answers more than 6 of its 10 questions", (family) => {
    const places = rightPlaces(family);
    const rules: Record<string, (i: number, onPage: number) => number> = {
      first: () => 0,
      last: () => 1,
      "first, last, first, ...": (i) => i % 2,
      "last, first, last, ...": (i) => 1 - (i % 2),
      "first, last, ... counting every control": (_, n) => n % 2,
      "last, first, ... counting every control": (_, n) => 1 - (n % 2),
    };
    const right = Object.entries(rules).map(([rule, place]) => [rule, places.filter((p, i) => p.place === place(i, p.onPage)).length] as const);
    expect(right.filter(([, n]) => n > 6)).toEqual([]);
    expect(right.filter(([rule, n]) => ["first", "last"].includes(rule) && n === 0)).toEqual([]);
  });

  it.each(FAMILIES)("%s: each answer is first in some lists and last in others", (family) => {
    const seen = new Set(rightPlaces(family).map((p) => `${p.answer} ${["first", "last"][p.place]}`));
    expect([...seen].sort()).toEqual(["No first", "No last", "Yes first", "Yes last"]);
  });

  // Targets that an engine reading only what first shows would never see.
  it.each([["workday", "Second Phone Code"], ["successfactors", "Currency"], ["select2", "Citizenship"]])("%s: the option asked for %s is past the first page or window", (family, label) => {
    load(family);
    const [k, c] = find(label);
    const shown = openList(k);
    const list = shown[0].closest('[role="listbox"]')!; // SuccessFactors: its first page
    const first = shown.filter((o) => list.contains(o)).map((o) => o.textContent!.trim());
    expect(first.length).toBeGreaterThanOrEqual(10);
    expect(first).not.toContain(c.want);
  });

  it("covers the spec's eight cases between them, and the recorded SuccessFactors states", () => {
    const seen = new Set<string>();
    for (const f of FAMILIES) {
      load(f);
      Object.values(state()).forEach((c) => c.cases.forEach((n) => seen.add(n)));
    }
    const recorded = ["chosen before the Fill", "last page full: maybe more", "no stored value beside the picklist", "option only on page 3: found by searching", "reverted by a click on another widget (assumed)", "text typed over a choice"];
    expect([...seen].sort()).toEqual([
      "duplicated list id", "input that keeps typed text", "late list that stays open", "missing aria-controls target",
      "near-identical options", "select2 with an empty select", "selected pill", "virtualized list",
      ...recorded,
    ].sort());
  });

  it.each(FAMILIES)("%s opens its list after the delay, not before, and commits a clicked option", (family) => {
    load(family, 1500);
    const [k, c] = Object.entries(state()).find(([, x]) => x.yesNo)!;
    const el = opener(k);
    press(el);
    el.focus();
    vi.advanceTimersByTime(1400);
    expect(option("Yes")).toBeUndefined();
    vi.advanceTimersByTime(200);
    press(option("Yes"));
    vi.advanceTimersByTime(200);
    expect([c.value, c.shown, c.search]).toEqual(["Yes", "Yes", ""]);
  });

  describe("SuccessFactors, as recorded", () => {
    let input: HTMLInputElement, hidden: HTMLInputElement, c: ControlState;
    const row = () => [input.value, input.title, hidden.value !== "", input.getAttribute("aria-expanded")];
    const choose = (label: string) => {
      press(input);
      vi.advanceTimersByTime(700);
      press(option(label));
      vi.advanceTimersByTime(30);
    };
    beforeEach(() => {
      load("successfactors");
      const [k, ctl] = find("Currency");
      c = ctl;
      input = document.querySelector(`[data-fixture="${k}"] input[role=combobox]`)!;
      hidden = document.querySelector(`[data-fixture="${k}"] input[type=hidden]`)!;
    });

    it("blank, open, chosen: the hidden input and the title are the commit; aria-expanded stays true", () => {
      expect(row()).toEqual(["", "", false, "false"]);
      press(input);
      expect(row()).toEqual(["", "", false, "true"]);
      expect(document.getElementById(input.getAttribute("aria-controls")!)).toBeNull(); // names a list that isn't there yet
      vi.advanceTimersByTime(460);
      expect(options()).toHaveLength(100);
      vi.advanceTimersByTime(200);
      expect(document.querySelectorAll(`[id="${input.getAttribute("aria-controls")}"]`)).toHaveLength(2);
      press(option("AMD"));
      vi.advanceTimersByTime(30);
      expect(row()).toEqual(["AMD", "AMD", true, "true"]);
      expect(options()).toHaveLength(0);
    });

    it("No Selection is a blank, not an answer", () => {
      choose("AMD");
      choose("No Selection");
      expect(row()).toEqual(["No Selection", "No Selection", false, "true"]);
      expect([c.value, c.shown, c.search]).toEqual(["", "", ""]);
    });

    it("the full label typed is not a choice, and a script blur leaves its list on the page", () => {
      choose("No Selection");
      type(input, "AMD");
      vi.advanceTimersByTime(1400);
      input.blur();
      vi.advanceTimersByTime(500);
      expect(row()).toEqual(["AMD", "No Selection", false, "false"]);
      expect(options().map((o) => o.textContent)).toEqual(["AMD"]);
      expect([c.value, c.search]).toEqual(["", "AMD"]);
    });

    it("typed over a choice: the stored choice stays, the text is left over", () => {
      choose("AMD");
      type(input, "EU");
      vi.advanceTimersByTime(1400);
      input.blur();
      expect(row()).toEqual(["EU", "AMD", true, "false"]);
      expect([c.value, c.search]).toEqual(["AMD", "EU"]);
      press(document.body);
      expect(input.value).toBe("AMD");
    });

    it("Escape before the list arrives doesn't stop it: the list appears and stays", () => {
      press(input);
      vi.advanceTimersByTime(100);
      key(input, "Escape", 27);
      expect(input.getAttribute("aria-expanded")).toBe("false");
      vi.advanceTimersByTime(2000);
      expect(options().length).toBeGreaterThan(0);
      key(input, "Escape", 27);
      expect(options()).toHaveLength(0);
    });

    it("loads a third page only on scrolling, all pages under one id; search reaches it", () => {
      const [k] = find("Country");
      const country = document.querySelector<HTMLInputElement>(`[data-fixture="${k}"] input[role=combobox]`)!;
      press(country);
      vi.advanceTimersByTime(3000);
      expect(options()).toHaveLength(200);
      const scroller = document.querySelector<HTMLElement>(".sf-combo-listselect")!;
      scroller.dispatchEvent(new Event("scroll"));
      vi.advanceTimersByTime(300);
      expect(document.querySelectorAll(`[id="${country.getAttribute("aria-controls")}"]`)).toHaveLength(3);
      type(country, "Zimb");
      vi.advanceTimersByTime(1400);
      expect(options().map((o) => o.textContent)).toEqual(["Zimbabwe"]);
    });

    it("choosing Country enables State/Province", () => {
      const state1 = document.querySelector<HTMLInputElement>(`[data-fixture="${find("State/Province")[0]}"] input[role=combobox]`)!;
      expect(state1.disabled).toBe(true);
      input = document.querySelector(`[data-fixture="${find("Country")[0]}"] input[role=combobox]`)!;
      choose("Andorra");
      expect(state1.disabled).toBe(false);
    });
  });

  it("SuccessFactors, recorded states: the page loads with controls in the states the recording saw", () => {
    load("successfactors-recorded");
    const at = (label: string) => {
      const r = document.querySelector(`[data-fixture="${find(label)[0]}"]`)!;
      const input = r.querySelector<HTMLInputElement>("input[role=combobox]")!;
      const c = find(label)[1];
      return [input.value, input.title, r.querySelector<HTMLInputElement>('input[type="hidden"]')?.value ?? null, c.value, c.shown, c.search];
    };
    const ten = Object.values(state()).filter((c) => c.yesNo);
    expect(ten.map((c) => at(c.label)[0])).toEqual(ten.map((_, i) => (i % 2 ? "" : "No Selection")));
    expect(ten.map((c) => at(c.label).slice(3).join(""))).toEqual(Array(10).fill(""));
    expect(at("Currency")).toEqual(["AMD", "AMD", expect.stringMatching(/^\d+$/), "AMD", "AMD", ""]);
    expect(at("Salary currency")).toEqual(["EU", "AMD", expect.stringMatching(/^\d+$/), "AMD", "EU", "EU"]);
    expect(at("Preferred office")).toEqual(["", "", null, "", "", ""]);
    expect(options()).toEqual([]);
  });

  it("Workday: the selected pill is a role=option before anything is opened; the long list is virtualized", () => {
    load("workday");
    expect(document.querySelector('[data-automation-id="selectedItem"]')?.getAttribute("role")).toBe("option");
    const [k, c] = Object.entries(state()).find(([, x]) => x.cases.includes("virtualized list"))!;
    const input = document.querySelector<HTMLInputElement>(`[data-fixture="${k}"] input[data-uxi-widget-type=selectinput]`)!;
    press(input);
    vi.advanceTimersByTime(100);
    const items = Array.from(document.querySelectorAll('[data-automation-id="activeListContainer"] [role="option"]'));
    expect(items.length).toBeLessThan(Number(items[0].getAttribute("aria-setsize")));
    type(input, "Portug");
    key(input, "Enter", 13);
    vi.advanceTimersByTime(100);
    press(document.querySelector('[data-automation-id="activeListContainer"] [role="option"]')!);
    expect([c.value, c.shown, c.search]).toEqual(["Portugal (+351)", "Portugal (+351)", ""]);
  });

  it("Workday: rewriting the button from a script doesn't change the choice", () => {
    load("workday");
    const [k, c] = Object.entries(state()).find(([, x]) => x.yesNo)!;
    const button = document.querySelector<HTMLButtonElement>(`[data-fixture="${k}"] button`)!;
    button.textContent = "Yes";
    button.value = "x";
    vi.advanceTimersByTime(200);
    expect([c.value, button.textContent, button.value]).toEqual(["", "Select One", ""]);
  });

  it("Workday: choosing Country clears the region chosen before", () => {
    load("workday");
    const region = find("Region")[1];
    expect(region.value).not.toBe("");
    expect(Object.values(state()).filter((c) => c.clearedBy).map((c) => [c.label, c.clearedBy])).toEqual([["Region", "Country"]]);
    press(document.querySelector(`[data-fixture="${find("Country")[0]}"] button`)!);
    vi.advanceTimersByTime(50);
    press(option("Spain"));
    expect(region.value).toBe("");
  });

  it.each(["select2", "bootstrap-select"])("%s: the hidden select changes the choice only through its change event", (family) => {
    load(family);
    const [k, c] = Object.entries(state()).find(([, x]) => x.yesNo)!;
    const select = document.querySelector<HTMLSelectElement>(`[data-fixture="${k}"] select`)!;
    select.value = Array.from(select.options).find((o) => o.text === "Yes")!.value;
    vi.advanceTimersByTime(200);
    expect(c.value).toBe("");
    select.dispatchEvent(new Event("change", { bubbles: true }));
    expect([c.value, c.shown]).toEqual(["Yes", "Yes"]);
  });

  it("select2: the empty select takes its option from the popup", () => {
    load("select2");
    const [k, c] = Object.entries(state()).find(([, x]) => x.cases.includes("select2 with an empty select"))!;
    const box = document.querySelector(`[data-fixture="${k}"]`)!;
    expect(box.querySelectorAll("option")).toHaveLength(0);
    press(box.querySelector("input")!);
    vi.advanceTimersByTime(1100);
    expect(options()).toHaveLength(10);
    type(box.querySelector("input")!, "Portug");
    vi.advanceTimersByTime(1100);
    press(option("Portugal"));
    expect([c.value, c.shown]).toEqual(["Portugal", "Portugal"]);
  });

  it("aria: some inputs keep typed text that was never chosen", () => {
    load("aria");
    const [k, c] = Object.entries(state()).find(([, x]) => x.cases.includes("input that keeps typed text"))!;
    const input = document.querySelector<HTMLInputElement>(`[data-fixture="${k}"] input`)!;
    input.focus();
    type(input, "Yes");
    input.blur();
    vi.advanceTimersByTime(200);
    expect([c.value, input.value, c.search]).toEqual(["", "Yes", "Yes"]);
  });
});
