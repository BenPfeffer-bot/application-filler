import { describe, expect, it } from "vitest";
import { answerLimit, buildDraftRequest, countWords, fitToLimit, isOpenQuestion, postingText } from "../src/core/drafts.ts";
import { extractFields, type FieldDescriptor } from "../src/core/fields.ts";
import { migrateProfile } from "../src/core/profile.ts";

const field = (label: string, extra: Partial<FieldDescriptor> = {}): FieldDescriptor => ({
  id: "f1",
  kind: "textarea",
  label,
  name: "",
  placeholder: "",
  autocomplete: "",
  required: false,
  section: "",
  currentValue: "",
  ...extra,
});

describe("open questions", () => {
  it.each([
    ["Why do you want to join us?", true],
    ["Why Northwind Labs? (optional)", true],
    ["Why are you a good fit for this role?", true],
    ["Tell us about a project you're proud of", true],
    ["What interests you about this position?", true],
    ["Describe a time you disagreed with a teammate.", true],
    ["How would you approach your first 90 days?", true],
    ["Additional information", false],
    ["Is there anything else you'd like us to know?", false],
    ["Cover letter", false],
    ["How did you hear about us?", false],
    ["Description", false],
    ["Relevant coursework", false],
    ["Short description", false],
    ["Skills", false],
    ["Please describe your gender identity", false],
  ])("%s → %s", (label, open) => {
    expect(isOpenQuestion(field(label))).toBe(open);
  });

  it("drafts cover letters only when turned on", () => {
    expect(isOpenQuestion(field("Cover letter"), { coverLetters: true })).toBe(true);
  });

  it("needs a long box: a short text input isn't an essay, a long one can be", () => {
    expect(isOpenQuestion(field("Why do you want to join us?", { kind: "text" }))).toBe(false);
    expect(isOpenQuestion(field("Why do you want to join us?", { kind: "text", maxLength: 500 }))).toBe(true);
  });

  it("leaves role descriptions in Work Experience blocks alone", () => {
    expect(isOpenQuestion(field("Describe your role", { block: { kind: "experience", index: 0, extra: false } }))).toBe(false);
  });
});

describe("length limits", () => {
  it("reads maxlength and limits written in the label or placeholder", () => {
    document.body.innerHTML = `<label for="a">Why us? (max 150 words)</label><textarea id="a" maxlength="1200"></textarea>
      <label for="b">Tell us about a project</label><textarea id="b" placeholder="Up to 1,000 characters"></textarea>`;
    const [a, b] = extractFields(document);
    expect(answerLimit(a)).toEqual({ chars: 1200, words: 150 });
    expect(answerLimit(b)).toEqual({ chars: 1000 });
  });

  it("cuts an over-long draft at the last sentence that fits", () => {
    const text = "First sentence here. Second sentence is here. Third one runs past the limit.";
    expect(fitToLimit(text, { chars: 50 })).toBe("First sentence here. Second sentence is here.");
    expect(fitToLimit(text, { words: 5 })).toBe("First sentence here.");
    expect(fitToLimit("Short.", { chars: 50 })).toBe("Short.");
    expect(countWords(fitToLimit("one two three four five six", { words: 4 }))).toBeLessThanOrEqual(4);
  });
});

describe("job posting text", () => {
  it("keeps the posting and leaves out the form, scripts and hidden text", () => {
    document.body.innerHTML = `<h1>Senior Backend Engineer</h1><p>Tallyhook · Remote</p>
      <ul><li>5+ years with Go</li><li>Payments or ledger systems</li></ul>
      <div hidden>secret banner</div><script>var x = "code";</script>
      <form><label>First name</label><input><p>Form help text</p></form>`;
    const t = postingText(document);
    expect(t.split("\n")).toEqual(["Senior Backend Engineer", "Tallyhook · Remote", "5+ years with Go", "Payments or ledger systems"]);
  });

  it("caps the length", () => {
    document.body.innerHTML = `<p>${"word ".repeat(5000)}</p>`;
    expect(postingText(document, 1000).length).toBeLessThanOrEqual(1000);
  });
});

describe("draft request", () => {
  const profile = migrateProfile({ firstName: "Maya", skills: ["Go"] });
  const base = { question: "Why us?", limit: { chars: 600 }, posting: "Payments engineer. Go required.", pageTitle: "Tallyhook", tone: "direct" as const, variant: "default" as const };

  it("sends the posting, the question and the limit", () => {
    const r = buildDraftRequest(base, profile, [{ label: "Notice period", value: "4 weeks" }], new Date("2026-11-21"));
    expect(r.user).toContain("<job_posting>\nPayments engineer. Go required.\n</job_posting>");
    expect(r.user).toContain("<question>Why us?</question>");
    expect(r.user).toContain("at most 600 characters");
    expect(r.user).toContain('"answer": "4 weeks"');
    expect(r.user).not.toContain("previous_draft");
  });

  it("reworks the previous draft for shorter / more specific", () => {
    const r = buildDraftRequest({ ...base, variant: "shorter", previous: "Old draft." }, profile, []);
    expect(r.user).toContain("<previous_draft>\nOld draft.\n</previous_draft>");
    expect(r.user).toContain("about half as long");
  });

  it("says so when the page has no posting", () => {
    expect(buildDraftRequest({ ...base, posting: " " }, profile, []).user).toContain("no job posting text found");
  });
});

describe("review and inline helper", () => {
  it("lists a blank open question as 'open', inserts a draft, and undo restores the blank box", async () => {
    const { buildReview, startSession, insertDraft, undoField } = await import("../src/core/review.ts");
    document.body.innerHTML = `<label for="w">Why do you want to join us? (max 100 words)</label><textarea id="w" maxlength="600" required></textarea>
      <label for="c">Cover letter</label><textarea id="c"></textarea>`;
    const fields = extractFields(document);
    const result = { filled: [], skipped: [], snapshots: {}, shown: {}, targets: {} };
    const items = buildReview(fields, [], result);
    expect(items.find((i) => i.label.startsWith("Why"))).toMatchObject({ status: "open", limit: { chars: 600, words: 100 } });
    expect(items.some((i) => i.label === "Cover letter")).toBe(false);
    startSession(document, fields, result, items);
    const box = document.getElementById("w") as HTMLTextAreaElement;
    expect(insertDraft(fields[0].id, "My draft.")).toBe(true);
    expect(box.value).toBe("My draft.");
    expect(await undoField(fields[0].id)).toBe(true);
    expect(box.value).toBe("");
  });

  it("shows a card under the focused field and offers a draft for open questions", async () => {
    const { startInline, EMPTY_DRAFT } = await import("../src/ui/inline.ts");
    document.body.innerHTML = `<label for="w">Why us?</label><textarea id="w" data-af-id="f0"></textarea><input id="other">`;
    const w = document.getElementById("w")!;
    w.getBoundingClientRect = () => ({ left: 10, top: 10, right: 410, bottom: 90, width: 400, height: 80, x: 10, y: 10, toJSON: () => ({}) });
    const asked: string[] = [];
    const item = { fieldId: "f0", label: "Why us?", section: "", value: "", origin: null, status: "open" as const, required: false, undoable: false, limit: { chars: 600 } };
    const ui = startInline(document, {
      item: (id) => (id === "f0" ? item : undefined),
      element: (id) => document.querySelector(`[data-af-id="${id}"]`),
      draft: () => EMPTY_DRAFT,
      requestDraft: (id, variant) => asked.push(`${id}:${variant}`),
      insert: () => {},
      undo: () => {},
    });
    const card = () => document.getElementById("application-filler-inline")!.shadowRoot!.querySelector(".card") as HTMLElement;
    document.getElementById("w")!.focus();
    expect(card().hidden).toBe(false);
    expect(card().textContent).toContain("Limit: 600 characters");
    const draftBtn = Array.from(card().querySelectorAll("button")).find((b) => b.textContent?.includes("Draft an answer"))!;
    draftBtn.click();
    expect(asked).toEqual(["f0:default"]);
    document.getElementById("other")!.focus();
    expect(card().hidden).toBe(true);
    ui.stop();
    expect(document.getElementById("application-filler-inline")).toBeNull();
  });
});

describe("review panel", () => {
  it("keeps its buttons in place when answer memory updates (a click in progress isn't lost)", async () => {
    const { showPanel } = await import("../src/ui/panel.ts");
    document.body.innerHTML = "";
    const item = { fieldId: "f0", label: "Why us?", section: "", value: "", origin: null, status: "open" as const, required: true, undoable: false };
    const drafted: string[] = [];
    const panel = showPanel(document, [item], { onFocus() {}, onUndo: () => true, onUndoAll: () => [], onDraft: (id) => drafted.push(id) });
    const btn = () => document.getElementById("application-filler-review")!.shadowRoot!.querySelector<HTMLButtonElement>("button.draftbtn")!;
    const before = btn();
    panel.setRemember({ mode: "ask", pending: [{ question: "Notice period", answer: "4 weeks" }] }); // fired by focusout on mousedown
    expect(before.isConnected).toBe(true);
    before.click();
    expect(drafted).toEqual(["f0"]);
  });
});
