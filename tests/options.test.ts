import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Answer } from "../src/core/answers.ts";
import { answerKey } from "../src/core/eligibility.ts";
import { DEFAULT_COUNTING } from "../src/core/skills.ts";

const US = "Are you authorized to work in the US?";
const UK = "Are you authorized to work in the UK?";
const GENERIC = "Are you authorized to work in this position?";
const OVERWRITTEN = "Check this answer: it may have been replaced by one you gave on a form. Not used until you confirm it.";
const NO_COUNTRY = "Check this answer: it doesn't say which country it's about. Not used until you confirm it.";

const stored = (question: string, p: Partial<Answer> = {}): Answer => ({ question, key: answerKey(question), answer: "Yes", source: "learned", lastUsed: 1, count: 1, ...p });

type Sent = { type: string; answers?: Answer[]; neverRemember?: { key: string; question: string }[] };

/** Opens the Settings page on these answers; returns its rows and the messages it sends. */
async function settings(answers: Answer[], reply: () => unknown = () => ({ ok: true, data: true })) {
  const html = readFileSync(join(process.cwd(), "src/options/options.html"), "utf8");
  document.body.innerHTML = new DOMParser().parseFromString(html, "text/html").body.innerHTML;
  const sent: Sent[] = [];
  let gate: Promise<void> | undefined;
  vi.stubGlobal("IntersectionObserver", class { observe() {} });
  const state = {
    backend: "subscription", hasApiKey: false, cvName: null, profile: null, extras: [], answers, rememberMode: "ask", neverRemember: [], gpaPolicy: "share",
    skillCounting: DEFAULT_COUNTING, skillOverrides: [], activity: [], enabledSites: [], disabledSites: [], vault: { addresses: [], emails: [], phones: [], names: [] },
  };
  vi.stubGlobal("chrome", {
    runtime: {
      async sendMessage(m: Sent) {
        if (m.type === "af:getState") await gate;
        if (m.type === "af:getState") return { ok: true, data: structuredClone(state) };
        sent.push(structuredClone(m));
        const r = reply() as { ok: boolean };
        if (r.ok && m.answers) state.answers = structuredClone(m.answers);
        return r;
      },
    },
  });
  vi.resetModules();
  await import("../src/options/options.ts");
  await vi.waitFor(() => expect(document.querySelectorAll("#answers .answer")).toHaveLength(answers.length));
  const row = (question: string) => [...document.querySelectorAll<HTMLElement>("#answers .answer")].find((r) => r.querySelector<HTMLInputElement>(".answer-q")!.value === question)!;
  const button = (question: string, text: string) => [...row(question).querySelectorAll("button")].find((b) => b.textContent === text && !b.hidden);
  const type = (question: string, cls: "answer-q" | "answer-v", text: string) => (row(question).querySelector<HTMLInputElement>(`.${cls}`)!.value = text);
  /** Another page or a form changes what is stored. */
  const elsewhere = (change: (stored: Answer[]) => Answer[]) => (state.answers = change(state.answers));
  /** Holds replies to af:getState until the returned function is called. */
  const hold = () => {
    let release!: () => void;
    gate = new Promise((r) => (release = r));
    return release;
  };
  return { sent, row, button, type, elsewhere, hold, stored: () => state.answers, status: () => document.getElementById("answersStatus")!.textContent };
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("Settings: answers to confirm", () => {
  it("says why an answer is not used, and only for those", async () => {
    const s = await settings([stored(US, { count: 2, needsConfirm: true }), stored(GENERIC, { needsConfirm: true }), stored("Notice period")]);
    expect(s.row(US).textContent).toContain(OVERWRITTEN);
    expect(s.row(GENERIC).textContent).toContain(NO_COUNTRY);
    expect(s.row("Notice period").textContent).not.toContain("Check this answer");
    expect(s.button("Notice period", "Confirm")).toBeUndefined();
  });

  it("Confirm makes the answer yours, saves it and takes the note away", async () => {
    const other = stored(GENERIC, { needsConfirm: true });
    const s = await settings([stored(US, { count: 2, needsConfirm: true }), other]);
    s.button(US, "Confirm")!.click();
    await vi.waitFor(() => expect(s.status()).toBe("Saved."));
    const { needsConfirm: _n, ...rest } = stored(US, { source: "saved" });
    expect(s.sent).toEqual([{ type: "af:saveSettings", answers: expect.arrayContaining([rest, other]) }]);
    expect(s.row(US).textContent).not.toContain("Check this answer");
    expect(s.row(US).textContent).toContain("Saved by you");
    expect(s.button(US, "Confirm")).toBeUndefined();
    expect(s.row(GENERIC).textContent).toContain(NO_COUNTRY);
  });

  it("keeps the note when saving fails", async () => {
    const s = await settings([stored(US, { count: 2, needsConfirm: true })], () => ({ ok: false, error: "storage is full" }));
    s.button(US, "Confirm")!.click();
    await vi.waitFor(() => expect(s.status()).toContain("storage is full"));
    expect(s.row(US).textContent).toContain(OVERWRITTEN);
    expect(s.button(US, "Confirm")).toBeDefined();
  });

  it("won't confirm a blank answer", async () => {
    const s = await settings([stored(US, { count: 2, needsConfirm: true })]);
    s.row(US).querySelector<HTMLInputElement>(".answer-v")!.value = " ";
    s.button(US, "Confirm")!.click();
    await vi.waitFor(() => expect(s.status()).not.toBe(""));
    expect(s.sent).toEqual([]);
  });

  it("editing a row confirms it; saving an untouched one doesn't", async () => {
    const untouched = stored(GENERIC, { needsConfirm: true });
    const s = await settings([stored(US, { count: 2, needsConfirm: true }), untouched]);
    s.row(US).querySelector<HTMLInputElement>(".answer-v")!.value = "No";
    document.getElementById("saveAnswers")!.click();
    await vi.waitFor(() => expect(s.status()).toBe("Saved."));
    const saved = s.sent[0].answers!;
    const edited = saved.find((a) => a.question === US)!;
    expect(edited).toMatchObject({ answer: "No", source: "saved", count: 1, key: answerKey(US) });
    expect("needsConfirm" in edited).toBe(false);
    expect(saved.find((a) => a.question === GENERIC)).toEqual(untouched);
    expect(s.row(US).textContent).not.toContain("Check this answer");
    expect(s.row(GENERIC).textContent).toContain(NO_COUNTRY);
  });
});

const confirmed = (a: Answer) => {
  const { needsConfirm: _n, ...rest } = a;
  return { ...rest, source: "saved" as const, count: 1 };
};

describe("Settings: a row the candidate didn't touch", () => {
  const multi = stored(US, { answer: "No,\n        I need sponsorship", count: 2, needsConfirm: true });
  const flaggedUk = stored(UK, { count: 2, needsConfirm: true });

  it.each([["line breaks", "No,\n  I need sponsorship"], ["outer spaces", "  Yes "], ["only spaces", "   "]])("is saved as it was when its value holds %s", async (_what, value) => {
    const a = stored(US, { answer: value, count: 2, needsConfirm: true });
    const s = await settings([a, flaggedUk]);
    document.getElementById("saveAnswers")!.click();
    await vi.waitFor(() => expect(s.status()).toBe("Saved."));
    expect(s.stored()).toEqual([a, flaggedUk]);
    document.getElementById("saveAnswers")!.click();
    await vi.waitFor(() => expect(s.sent).toHaveLength(2));
    expect(s.stored()).toEqual([a, flaggedUk]);
  });

  it("keeps its question's line breaks too", async () => {
    const a = stored(`Are you authorized\nto work in the US?`, { count: 2, needsConfirm: true });
    const s = await settings([a]);
    document.getElementById("saveAnswers")!.click();
    await vi.waitFor(() => expect(s.status()).toBe("Saved."));
    expect(s.stored()).toEqual([a]);
  });

  it("is not confirmed by Confirm on another row", async () => {
    const s = await settings([multi, flaggedUk]);
    s.button(UK, "Confirm")!.click();
    await vi.waitFor(() => expect(s.status()).toBe("Saved."));
    expect(s.stored()).toEqual([multi, confirmed(flaggedUk)]);
  });

  it("is confirmed as stored by its own Confirm", async () => {
    const s = await settings([multi]);
    s.button(US, "Confirm")!.click();
    await vi.waitFor(() => expect(s.status()).toBe("Saved."));
    expect(s.stored()).toEqual([confirmed(multi)]);
  });
});

describe("Settings: Confirm changes only its own answer", () => {
  const us = stored(US, { count: 2, needsConfirm: true });
  const uk = stored(UK, { count: 2, needsConfirm: true });

  it("keeps an answer learned since the page was opened", async () => {
    const s = await settings([us]);
    const learned = stored("Notice period", { answer: "2 weeks" });
    s.elsewhere((xs) => [...xs, learned]);
    s.button(US, "Confirm")!.click();
    await vi.waitFor(() => expect(s.status()).toBe("Saved."));
    expect(s.stored()).toEqual([confirmed(us), learned]);
  });

  it("saves no unsaved edit or removal of other rows, and leaves them on the page", async () => {
    const notice = stored("Notice period", { answer: "2 weeks" });
    const s = await settings([us, uk, notice]);
    s.type(UK, "answer-v", "half-typ");
    s.button("Notice period", "Remove")!.click();
    s.button(US, "Confirm")!.click();
    await vi.waitFor(() => expect(s.status()).toBe("Saved."));
    expect(s.stored()).toEqual([confirmed(us), uk, notice]);
    expect(s.row(UK).textContent).toContain(OVERWRITTEN);
    expect(s.row(UK).querySelector<HTMLInputElement>(".answer-v")!.value).toBe("half-typ");
  });

  it("does not bring back a flag removed in another tab", async () => {
    const s = await settings([us, uk]);
    s.elsewhere(([a, b]) => [a, confirmed(b)]);
    s.button(US, "Confirm")!.click();
    await vi.waitFor(() => expect(s.status()).toBe("Saved."));
    expect(s.stored()).toEqual([confirmed(us), confirmed(uk)]);
    s.button(UK, "Confirm")!.click();
    await vi.waitFor(() => expect(s.button(UK, "Confirm")).toBeUndefined());
    expect(s.stored()).toEqual([confirmed(us), confirmed(uk)]);
  });

  it("does not confirm a value the candidate hasn't seen", async () => {
    const s = await settings([us]);
    s.elsewhere(([a]) => [{ ...a, answer: "No", count: 3 }]);
    s.button(US, "Confirm")!.click();
    await vi.waitFor(() => expect(s.status()).toContain("changed"));
    expect(s.sent).toEqual([]);
    expect(s.row(US).querySelector<HTMLInputElement>(".answer-v")!.value).toBe("No");
    s.button(US, "Confirm")!.click();
    await vi.waitFor(() => expect(s.stored()[0]).toMatchObject({ answer: "No", source: "saved", count: 1 }));
  });

  it("saves the row's own edit", async () => {
    const s = await settings([us, uk]);
    s.type(US, "answer-v", "No, TN visa");
    s.button(US, "Confirm")!.click();
    await vi.waitFor(() => expect(s.status()).toBe("Saved."));
    expect(s.stored()[0]).toMatchObject({ answer: "No, TN visa", source: "saved", count: 1, key: answerKey(US) });
    expect(s.stored()[0].needsConfirm).toBeUndefined();
    expect(s.stored()[1]).toEqual(uk);
  });

  it.each([["blanked", ""], ["put back to what it showed", "Yes"]])("saves the edit it was asked to confirm when the row is %s meanwhile", async (_what, text) => {
    const s = await settings([us]);
    const release = s.hold();
    s.type(US, "answer-v", "No, TN visa");
    s.button(US, "Confirm")!.click();
    s.type(US, "answer-v", text);
    release();
    await vi.waitFor(() => expect(s.status()).toBe("Saved."));
    expect(s.stored()).toMatchObject([{ question: US, answer: "No, TN visa", source: "saved", count: 1 }]);
    expect(s.stored()[0].needsConfirm).toBeUndefined();
  });

  it.each(["learned", "saved"] as const)("never replaces another answer to the same question (%s row)", async (source) => {
    const s = await settings([{ ...us, source }]);
    const other = stored(US, { answer: "No, German citizen", source: "saved" });
    s.elsewhere(() => [other]);
    s.type(US, "answer-v", "No, TN visa");
    s.button(US, "Confirm")!.click();
    await vi.waitFor(() => expect(s.status()).toContain("removed"));
    expect(s.sent).toEqual([]);
    expect(s.stored()).toEqual([other]);
  });

  it("says so when the answer was removed elsewhere", async () => {
    const s = await settings([us]);
    s.elsewhere(() => []);
    s.button(US, "Confirm")!.click();
    await vi.waitFor(() => expect(s.status()).toContain("removed"));
    expect(s.sent).toEqual([]);
  });
});

describe("Settings: Never remember and failed saves", () => {
  it("stores a key that leaves the country question free", async () => {
    const s = await settings([stored(GENERIC, { needsConfirm: true })]);
    s.button(GENERIC, "Never remember")!.click();
    await vi.waitFor(() => expect(s.sent).toHaveLength(1));
    const never = s.sent[0].neverRemember!;
    expect(never.map((n) => n.question)).toEqual([GENERIC]);
    const { shouldRemember } = await import("../src/core/answers.ts");
    expect(shouldRemember({ question: US, answer: "Yes" }, new Set(never.map((n) => n.key)))).toBe(true);
  });

  it("keeps the row and the list when Never remember fails, and says so", async () => {
    const s = await settings([stored("Notice period")], () => ({ ok: false, error: "storage is full" }));
    s.button("Notice period", "Never remember")!.click();
    await vi.waitFor(() => expect(s.status()).toContain("storage is full"));
    expect(s.row("Notice period")).toBeDefined();
    expect(document.getElementById("neverBox")!.hidden).toBe(true);
  });

  it("says so when Save answers fails", async () => {
    const s = await settings([stored("Notice period")], () => ({ ok: false, error: "storage is full" }));
    document.getElementById("saveAnswers")!.click();
    await vi.waitFor(() => expect(s.status()).toContain("storage is full"));
  });
});
