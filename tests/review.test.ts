import { afterEach, describe, expect, it, vi } from "vitest";
import { extractFields } from "../src/core/fields.ts";
import type { MatchResponse } from "../src/core/llmMatcher.ts";
import { fillPage } from "../src/core/pipeline.ts";
import { clearSession, undoAll, undoField } from "../src/core/review.ts";
import { showPanel } from "../src/ui/panel.ts";
import { sampleProfile, setBody } from "./helpers.ts";

const FORM = `
  <label for="fn">First name *</label><input id="fn">
  <label for="em">Email</label><input id="em" value="old@example.com">
  <label for="yrs">Years of experience</label><input id="yrs" type="number">
  <label for="ctry">Country</label><select id="ctry"><option value="">--</option><option value="uk">United Kingdom</option></select>
  <fieldset><legend>Willing to relocate?</legend><label><input type="radio" name="rel" value="y">Yes</label><label><input type="radio" name="rel" value="n">No</label></fieldset>
  <label for="ssn">National insurance number</label><input id="ssn" required>
  <label for="hobby">Hobbies</label><input id="hobby">`;

/** Fake model: answers by label, with the origin/confidence a real answer would carry. */
function llm(answers: Record<string, Partial<MatchResponse["answers"][number]>>) {
  return {
    async matchFields(req: { user: string }) {
      const fields = JSON.parse(/<fields>\n([\s\S]*)\n<\/fields>/.exec(req.user)![1]) as Array<{ id: string; label: string }>;
      return {
        answers: fields.map((f) => ({ fieldId: f.id, value: null, values: null, origin: "inferred" as const, confidence: "high" as const, ...answers[f.label] })),
      };
    },
  };
}

const read = () => ({
  fn: (document.getElementById("fn") as HTMLInputElement).value,
  em: (document.getElementById("em") as HTMLInputElement).value,
  yrs: (document.getElementById("yrs") as HTMLInputElement).value,
  ctry: (document.getElementById("ctry") as HTMLSelectElement).value,
  rel: (document.querySelector('input[name="rel"]:checked') as HTMLInputElement | null)?.value ?? "",
});

afterEach(() => clearSession());

describe("fill review", () => {
  it("groups fields into check / needs / filled with their sources", async () => {
    setBody(FORM);
    const r = await fillPage(document, {
      profile: sampleProfile(),
      extras: [{ label: "Willing to relocate", value: "Yes" }],
      llm: llm({
        "Years of experience": { value: "10", origin: "inferred" },
        Country: { value: "United Kingdom", origin: "cv" },
        "Willing to relocate?": { value: "Yes", origin: "answer", answerId: "a1" },
        Hobbies: { value: "Chess", origin: "inferred", confidence: "low" },
      }),
    });
    const by = Object.fromEntries(r.items.map((i) => [i.label, i]));
    expect(by["First name"]).toMatchObject({ status: "filled", origin: "cv", value: "Ada", required: true });
    expect(by["Country"]).toMatchObject({ status: "filled", origin: "cv", value: "United Kingdom" });
    expect(by["Willing to relocate?"]).toMatchObject({ status: "filled", origin: "answer", value: "Yes" });
    expect(by["Years of experience"]).toMatchObject({ status: "check", origin: "inferred" });
    expect(by["Hobbies"]).toMatchObject({ status: "check", reason: "Claude wasn't sure" });
    expect(by["National insurance number"]).toMatchObject({ status: "needs", required: true });
    expect(by["Email"]).toBeUndefined(); // already had a value: left alone, not listed
    // "Filled" in the panel = fields that actually changed
    expect(r.items.filter((i) => i.status !== "needs").length).toBe(r.filled.length);
    expect(r.items.map((i) => i.status)).toEqual(["check", "check", "needs", "filled", "filled", "filled"]);
    // outlines: style differs by status, not only by colour
    expect(document.getElementById("yrs")!.style.outline).toContain("dashed");
    expect(document.getElementById("ssn")!.style.outline).toContain("dotted");
    expect(document.getElementById("fn")!.style.outline).toContain("solid");
  });

  it("undo restores exactly what was there before, field by field or all at once", async () => {
    setBody(FORM);
    const before = read();
    const r = await fillPage(document, {
      profile: sampleProfile(),
      extras: [],
      llm: llm({ "Years of experience": { value: "10" }, Country: { value: "uk" }, "Willing to relocate?": { value: "No" } }),
    });
    expect(read()).toEqual({ fn: "Ada", em: "old@example.com", yrs: "10", ctry: "uk", rel: "n" });
    const fn = r.items.find((i) => i.label === "First name")!;
    expect(await undoField(fn.fieldId)).toBe(true);
    expect(read().fn).toBe("");
    expect(document.getElementById("fn")!.hasAttribute("data-af-filled")).toBe(false);
    expect(await undoAll()).toEqual([]);
    expect(read()).toEqual(before);
    expect(document.querySelectorAll("[data-af-filled]").length).toBe(0);
  });

  it("renders the panel in a shadow root, outside field extraction, and Undo works from it", async () => {
    setBody(FORM);
    const fieldCount = extractFields(document).length;
    const r = await fillPage(document, { profile: sampleProfile(), extras: [], llm: llm({ "Years of experience": { value: "10" } }) });
    showPanel(document, r.items, { onFocus: () => {}, onUndo: undoField, onUndoAll: undoAll });
    const root = document.getElementById("application-filler-review")!.shadowRoot!;
    expect(root.querySelector(".counts")!.textContent).toBe("2 filled · 1 to check · 1 need you");
    expect(extractFields(document).length).toBe(fieldCount);
    root.querySelector<HTMLButtonElement>('button[aria-label="Undo First name"]')!.click();
    await vi.waitFor(() => expect(read().fn).toBe(""));
    expect(root.querySelector(".counts")!.textContent).toBe("1 filled · 1 to check · 1 need you");
    root.querySelector<HTMLButtonElement>("footer button")!.click();
    await vi.waitFor(() => expect(read().yrs).toBe(""));
  });
});
