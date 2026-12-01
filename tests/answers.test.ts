import { describe, expect, it, vi } from "vitest";
import { answersForPrompt, confirmAnswer, isSensitive, mergeAnswers, migrateAnswers, neverEntry, normalizeQuestion, setSavedAnswers, shouldRemember, type Answer, type CapturedAnswer } from "../src/core/answers.ts";
import { readAnswer, startCapture } from "../src/core/capture.ts";
import { answerKey } from "../src/core/eligibility.ts";
import { extractFields } from "../src/core/fields.ts";
import { setBody } from "./helpers.ts";

describe("answer memory store", () => {
  it("treats rewordings of the same question as one", () => {
    expect(normalizeQuestion("Are you willing to relocate?")).toBe(normalizeQuestion("Willing to relocate for this role?"));
    expect(normalizeQuestion("Are you willing to relocate?")).not.toBe(normalizeQuestion("Are you willing to travel?"));
  });

  it("never remembers secrets, ID numbers or demographic answers", () => {
    expect(isSensitive("Social Security Number", "123-45-6789")).toBe(true);
    expect(isSensitive("Anything", "123-45-6789")).toBe(true);
    expect(isSensitive("Card number", "4111 1111 1111 1111")).toBe(true);
    expect(isSensitive("Gender", "Female")).toBe(true);
    expect(isSensitive("Are you a protected veteran?", "No")).toBe(true);
    expect(isSensitive("Date of birth", "1990-01-01")).toBe(true);
    expect(isSensitive("Earliest start date", "2027-01-15")).toBe(false);
    expect(isSensitive("Phone", "+1 415 555 0132")).toBe(false);
  });

  it("merges captured answers: new questions added, rewordings updated, blocked ones skipped", () => {
    const captured: CapturedAnswer[] = [
      { question: "Are you willing to relocate?", answer: "Yes" },
      { question: "Gender", answer: "Female" },
      { question: "Why do you want to work here?", answer: "x".repeat(300) },
      { question: "Notice period", answer: "2 weeks" },
    ];
    let store = mergeAnswers([], captured, "jobs.example.com", new Set([normalizeQuestion("Notice period")]), 1);
    expect(store.map((a) => [a.question, a.answer, a.count])).toEqual([["Are you willing to relocate?", "Yes", 1]]);
    store = mergeAnswers(store, [{ question: "Willing to relocate for this role?", answer: "No" }], "other.example.com", new Set(), 2);
    expect(store).toHaveLength(1);
    expect(store[0]).toMatchObject({ answer: "No", count: 2, host: "other.example.com", lastUsed: 2 });
  });

  it("keeps answers saved in settings ahead of learned ones", () => {
    let store = mergeAnswers([], [{ question: "Notice period", answer: "1 month" }], "a.com", new Set(), 5);
    store = setSavedAnswers(store, [{ label: "Notice period", value: "2 weeks" }, { label: "Salary expectation", value: "90000" }], 1);
    expect(store.filter((a) => a.key === normalizeQuestion("Notice period"))).toHaveLength(1);
    expect(answersForPrompt(store)[0]).toEqual({ id: "a1", label: "Notice period", value: "2 weeks", source: "saved" });
  });
});

const US = "Are you authorized to work in the US?";
const UK = "Are you authorized to work in the UK?";
const GENERIC = "Are you authorized to work in this position?";
const WORKED = "Have you previously worked for us?";

const stored = (question: string, p: Partial<Answer> = {}): Answer => ({ question, key: normalizeQuestion(question), answer: "Yes", source: "learned", lastUsed: 1, count: 1, ...p });
const learn = (store: Answer[], question: string, answer: string, never: string[] = []) => mergeAnswers(store, [{ question, answer }], "jobs.example.com", new Set(never), 9);

describe("learning never overwrites Settings or another country's answer", () => {
  it("leaves the US answer alone when a question naming no country is answered", () => {
    const store = setSavedAnswers([], [{ label: US, value: "No" }], 1);
    expect(learn(store, GENERIC, "Yes")).toEqual(store);
  });

  it("drops a learned answer to a question answered in Settings", () => {
    const store = setSavedAnswers([], [{ label: "Notice period", value: "2 weeks" }, { label: US, value: "No" }], 1);
    expect(learn(store, "Your notice period?", "1 month")).toEqual(store);
    expect(learn(store, US, "Yes")).toEqual(store);
  });

  it("drops it too when an older learned answer to the same question comes first in the store", () => {
    const store = [stored("Notice period", { answer: "1 month" }), stored("Notice period", { answer: "2 weeks", source: "saved" })];
    expect(learn(store, "Notice period", "3 months")).toEqual(store);
  });

  it("keeps one learned answer per country", () => {
    const store = learn(learn([], US, "No"), UK, "Yes");
    expect(store.map((a) => [a.question, a.answer])).toEqual([[US, "No"], [UK, "Yes"]]);
    expect(learn(store, US, "Yes").map((a) => [a.answer, a.count])).toEqual([["Yes", 2], ["Yes", 1]]);
  });

  it("keeps an answer that awaits confirmation waiting when the question is answered again", () => {
    const [a] = learn([stored(US, { key: answerKey(US), count: 3, needsConfirm: true })], US, "No");
    expect(a).toMatchObject({ answer: "No", count: 4, needsConfirm: true });
  });

  it("keys Settings answers by country", () => {
    const store = setSavedAnswers([], [{ label: US, value: "No" }, { label: UK, value: "Yes" }], 1);
    expect(store.map((a) => a.key)).toEqual([answerKey(US), answerKey(UK)]);
    expect(store[0].key).not.toBe(normalizeQuestion(US));
  });
});

describe("shouldRemember", () => {
  const ok = (question: string, never: string[] = []) => shouldRemember({ question, answer: "Yes" }, new Set(never));

  it("refuses employer questions and eligibility questions naming no place", () => {
    expect(ok(WORKED)).toBe(false);
    expect(ok("Do you have relatives working at the company?")).toBe(false);
    expect(ok(GENERIC)).toBe(false);
    expect(ok("Will you require visa sponsorship?")).toBe(false);
    expect(ok("AUTHORIZED TO WORK FOR US?")).toBe(false);
  });

  it("accepts eligibility questions naming a place, and other questions", () => {
    expect(ok("authorized to work in the US?")).toBe(true);
    expect(ok("Do you need H-1B sponsorship?")).toBe(true);
    expect(ok("Are you willing to relocate?")).toBe(true);
  });

  it("respects never-remember entries under the old key and the new one", () => {
    expect(ok(US, [normalizeQuestion(US)])).toBe(false);
    expect(ok(US, [answerKey(US)])).toBe(false);
    expect(ok(US, [answerKey(UK)])).toBe(true);
  });
});

describe("neverEntry", () => {
  it("blocks the question itself", () => {
    for (const q of [US, "Notice period"]) expect(shouldRemember({ question: q, answer: "x" }, new Set([neverEntry(stored(q)).key]))).toBe(false);
  });

  it("made from a question naming no place, does not block the same question about a country", () => {
    const entry = neverEntry(stored(GENERIC, { needsConfirm: true }));
    expect(entry.question).toBe(GENERIC);
    expect(shouldRemember({ question: US, answer: "Yes" }, new Set([entry.key]))).toBe(true);
    expect(shouldRemember({ question: GENERIC, answer: "Yes" }, new Set([entry.key]))).toBe(false);
  });
});

describe("migrateAnswers", () => {
  const flags = (xs: Answer[]) => migrateAnswers(xs).map((a) => Boolean(a.needsConfirm));

  it("recomputes keys from the saved question", () => {
    expect(migrateAnswers([stored(US), stored("Notice period", { key: "stale" })]).map((a) => a.key)).toEqual([answerKey(US), normalizeQuestion("Notice period")]);
  });

  it("flags eligibility answers that may have been overwritten, and learned ones naming no place", () => {
    expect(flags([stored(US, { count: 2 }), stored(US, { count: 2, source: "saved" }), stored(GENERIC), stored(GENERIC, { count: 2 })])).toEqual([true, true, true, true]);
  });

  it("flags nothing else and keeps every answer", () => {
    const store = [stored(US), stored(GENERIC, { source: "saved" }), stored(WORKED, { count: 4 }), stored("Notice period", { count: 4 }), stored("Notice period", { count: 4, source: "saved" })];
    const out = migrateAnswers(store);
    expect(out.map(({ key: _k, ...a }) => a)).toEqual(store.map(({ key: _k, ...a }) => a));
  });

  it("does not change its input, and a second run changes nothing", () => {
    const store = [stored(US, { count: 2 }), stored(GENERIC), stored("Notice period", { count: 3 })];
    const before = structuredClone(store);
    const once = migrateAnswers(store);
    expect(store).toEqual(before);
    expect(migrateAnswers(once)).toEqual(once);
  });

  it("leaves a confirmed answer alone", () => {
    for (const a of migrateAnswers([stored(US, { count: 2 }), stored(GENERIC)])) {
      expect(a.needsConfirm).toBe(true);
      const confirmed = confirmAnswer(a);
      expect(confirmed).toMatchObject({ source: "saved", count: 1, answer: "Yes", question: a.question });
      expect("needsConfirm" in confirmed).toBe(false);
      expect(migrateAnswers([confirmed])).toEqual([confirmed]);
    }
  });

  it("takes the edited wording and its key", () => {
    expect(confirmAnswer(stored(GENERIC, { needsConfirm: true }), { question: US, answer: "No" })).toMatchObject({ question: US, key: answerKey(US), answer: "No", source: "saved", count: 1 });
  });
});

describe("answersForPrompt", () => {
  const store = [
    stored(US, { count: 2, needsConfirm: true }),
    stored(UK, { source: "saved", needsConfirm: true }),
    stored(WORKED),
    stored("Have you worked at Barclays?", { source: "saved" }),
    stored("Notice period", { answer: "2 weeks", lastUsed: 5 }),
  ];

  it("leaves out answers awaiting confirmation and learned employer answers", () => {
    expect(answersForPrompt(store)).toEqual([
      { id: "a1", label: "Have you worked at Barclays?", value: "Yes", source: "saved" },
      { id: "a2", label: "Notice period", value: "2 weeks", source: "learned" },
    ]);
  });

  it("gives unique ids, the same ones for the same store", () => {
    const many = Array.from({ length: 15 }, (_, i) => stored(`Question number ${i}`, { lastUsed: i }));
    const ids = answersForPrompt(many).map((a) => a.id);
    expect(new Set(ids).size).toBe(15);
    expect(answersForPrompt(many).map((a) => a.id)).toEqual(ids);
  });
});

describe("module cycle", () => {
  it.each(["answers", "eligibility", "places", "match"])("works when %s is imported first", async (first) => {
    vi.resetModules();
    await import(`../src/core/${first}.ts`);
    const answers = await import("../src/core/answers.ts");
    const eligibility = await import("../src/core/eligibility.ts");
    expect(eligibility.answerKey(US)).toBe(`${answers.normalizeQuestion(US)} @US`);
    expect(answers.migrateAnswers([stored(US)])[0].key).toBe(eligibility.answerKey(US));
  });
});

describe("capturing the candidate's own answers", () => {
  const FORM = `
    <label for="start">Earliest start date</label><input id="start">
    <fieldset><legend>Driver's license?</legend><label><input type="radio" name="dl" value="y">Yes</label><label><input type="radio" name="dl" value="n">No</label></fieldset>
    <label for="fn">First name</label><input id="fn" value="Ada">`;

  it("reports fields the candidate answers or corrects, not the filled baseline", () => {
    setBody(FORM);
    const fields = extractFields(document);
    let latest = new Map<string, CapturedAnswer>();
    const stop = startCapture(document, fields, (m) => (latest = m), { isUserEvent: () => true });
    const start = document.getElementById("start") as HTMLInputElement;
    start.value = "2027-01-15";
    start.dispatchEvent(new Event("change", { bubbles: true }));
    const yes = document.querySelector<HTMLInputElement>('input[value="y"]')!;
    yes.checked = true;
    yes.dispatchEvent(new Event("change", { bubbles: true }));
    expect([...latest.values()]).toEqual([
      { question: "Earliest start date", answer: "2027-01-15", options: undefined },
      { question: "Driver's license?", answer: "Yes", options: ["Yes", "No"] },
    ]);
    // corrections count; setting it back to the filled value drops it again
    const fn = document.getElementById("fn") as HTMLInputElement;
    fn.value = "Augusta";
    fn.dispatchEvent(new Event("input", { bubbles: true }));
    expect(latest.size).toBe(3);
    fn.value = "Ada";
    fn.dispatchEvent(new Event("input", { bubbles: true }));
    expect(latest.size).toBe(2);
    stop();
  });

  it("ignores the extension's own (untrusted) events", () => {
    setBody(FORM);
    const fields = extractFields(document);
    let calls = 0;
    const stop = startCapture(document, fields, () => calls++); // default: only trusted events
    const start = document.getElementById("start") as HTMLInputElement;
    start.value = "x";
    start.dispatchEvent(new Event("change", { bubbles: true }));
    expect(calls).toBe(0);
    stop();
  });

  it("reads select answers by their visible label", () => {
    setBody(`<label for="s">Work setup</label><select id="s"><option value="">--</option><option value="h">Hybrid</option></select>`);
    const [f] = extractFields(document);
    (document.getElementById("s") as HTMLSelectElement).value = "h";
    expect(readAnswer(f, [document.getElementById("s")!])).toBe("Hybrid");
  });
});
