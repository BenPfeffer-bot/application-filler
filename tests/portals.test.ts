// Failure modes found on live application portals (survey of November 2026).
import { describe, expect, it } from "vitest";
import { extractFields, findElements } from "../src/core/fields.ts";
import { applyAssignments, isResumeInput, restoreField, snapshotField } from "../src/core/fill.ts";
import { matchByRules } from "../src/core/ruleMatcher.ts";
import { readAnswer } from "../src/core/capture.ts";
import { sampleProfile, setBody } from "./helpers.ts";

const byLabel = (label: string) => extractFields(document).find((f) => f.label === label);

describe("Greenhouse: résumé input labelled 'Attach' inside a 'Resume/CV' group", () => {
  const html = `<div role="group" aria-labelledby="upload-label-resume" class="file-upload"><div id="upload-label-resume">Resume/CV<span class="required">*</span></div>
    <div><button type="button">Attach</button><label for="resume">Attach</label><input id="resume" type="file"></div></div>
    <div role="group" aria-labelledby="upload-label-cover_letter"><div id="upload-label-cover_letter">Cover Letter</div>
    <div><button type="button">Attach</button><label for="cover_letter">Attach</label><input id="cover_letter" type="file"></div></div>`;

  it("names each file input after its group and attaches the CV to the résumé one only", () => {
    setBody(html);
    const files = extractFields(document).filter((f) => f.kind === "file");
    expect(files.map((f) => f.label)).toEqual(["Resume/CV", "Cover Letter"]);
    expect(files.map(isResumeInput)).toEqual([true, false]);
  });
});

describe("Lever: question groups whose inputs are named cards[uuid][fieldN]", () => {
  const q = (text: string, n: string) => `<li class="application-question custom-question"><div><div class="application-label full-width multiple-choice"><div class="text">${text}<span class="required">✱</span></div></div>
    <div class="application-field full-width required-field"><ul data-qa="multiple-choice">
    <li><label><input type="radio" name="cards[1c71][${n}]" value="Yes"><span class="application-answer-alternative">Yes</span></label></li>
    <li><label><input type="radio" name="cards[1c71][${n}]" value="No"><span class="application-answer-alternative">No</span></label></li></ul></div></div></li>`;

  it("labels each group with its question", () => {
    setBody(`<ul>${q("Are you legally authorized to work in the country?", "field0")}${q("Will you require sponsorship?", "field1")}</ul>`);
    const radios = extractFields(document).filter((f) => f.kind === "radio");
    expect(radios.map((f) => f.label)).toEqual(["Are you legally authorized to work in the country?", "Will you require sponsorship?"]);
    expect(radios.every((f) => f.required)).toBe(true);
  });

  it("still takes the text right before an ordinary group", () => {
    setBody(`<p>Pronouns</p><div><label><input type="radio" name="p" value="a"> She/her</label><label><input type="radio" name="p" value="b"> He/him</label></div>`);
    expect(extractFields(document)[0].label).toBe("Pronouns");
  });
});

describe("Ashby: Yes/No questions made of aria-pressed buttons", () => {
  const html = `<div class="ashby-application-form-field-entry"><label for="q1">Will you now or in the future require sponsorship?</label>
    <div class="ashby-application-form-input-yesno"><button type="button" aria-pressed="false" data-option="yes">Yes</button><button type="button" aria-pressed="false" data-option="no">No</button>
    <input type="checkbox" name="q1" style="display:none"></div></div>`;
  const wire = () =>
    document.querySelectorAll(".ashby-application-form-input-yesno").forEach((g) => {
      const bs = Array.from(g.querySelectorAll("button"));
      bs.forEach((b) => b.addEventListener("click", () => bs.forEach((x) => x.setAttribute("aria-pressed", String(x === b)))));
    });

  it("sees the question as a choice between its buttons", () => {
    setBody(html);
    const f = extractFields(document);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ kind: "radio", label: "Will you now or in the future require sponsorship?", currentValue: "" });
    expect(f[0].options?.map((o) => o.label)).toEqual(["Yes", "No"]);
  });

  it("presses the matching button, reads it back, and undoes it", async () => {
    setBody(html);
    wire();
    const f = extractFields(document);
    const r = await applyAssignments(document, f, [{ fieldId: f[0].id, value: "No", source: "llm" }]);
    expect(r.filled).toEqual([f[0].id]);
    const els = findElements(document, f[0].id);
    expect(els.map((b) => b.getAttribute("aria-pressed"))).toEqual(["false", "true"]);
    expect(readAnswer(f[0], els)).toBe("No");
    expect(extractFields(document)[0].currentValue).toBe("no");
    await restoreField(f[0], els, r.snapshots[f[0].id]);
    expect(els.map((b) => b.getAttribute("aria-pressed"))).toEqual(["false", "false"]);
  });

  it("leaves ordinary toggle buttons alone", () => {
    setBody(`<div><button type="button" aria-pressed="false">Bold</button><button type="button" aria-pressed="false">Italic</button></div>`);
    expect(extractFields(document)).toHaveLength(0);
  });
});

describe("Recruitee: phone box pre-filled with only a dial code", () => {
  it("counts '+31' as blank so the phone number goes in", () => {
    setBody(`<label for="ph">Phone number</label><input type="tel" id="ph" value="+31">`);
    const f = extractFields(document);
    expect(f[0].currentValue).toBe("");
    expect(matchByRules(f, sampleProfile())[0]?.value).toBe("+44 20 5550 0101");
  });

  it("keeps a real number", () => {
    setBody(`<label for="ph">Phone number</label><input type="tel" id="ph" value="+31 6 1234 5678">`);
    expect(extractFields(document)[0].currentValue).toBe("+31 6 1234 5678");
  });
});

describe("Lever: location typeahead that keeps only a picked result", () => {
  function typeahead(cities: string[]) {
    setBody(`<li class="application-question"><label><div class="application-label">Current location</div><div class="application-field">
      <input class="location-input" id="loc" type="text" name="location"><input id="sel" type="hidden" name="selectedLocation">
      <div class="dropdown-container"><div class="dropdown-results"></div></div></div></label></li>`);
    const input = document.getElementById("loc") as HTMLInputElement;
    const hidden = document.getElementById("sel") as HTMLInputElement;
    const results = document.querySelector(".dropdown-results")!;
    input.addEventListener("input", () => {
      hidden.value = "";
      setTimeout(() => {
        results.replaceChildren(
          ...cities
            .filter((c) => c.toLowerCase().includes(input.value.toLowerCase()))
            .map((c) => {
              const d = document.createElement("div");
              d.textContent = c;
              d.addEventListener("mousedown", () => ((input.value = c), (hidden.value = c)));
              return d;
            }),
        );
      }, 20);
    });
    return { input, hidden };
  }

  it("types the city and picks the matching result", async () => {
    const { input, hidden } = typeahead(["San Francisco de Macorís, Dominican Republic", "London, England, United Kingdom", "London, Ontario, Canada"]);
    const f = extractFields(document);
    expect(f[0].typeahead).toBe(true);
    const r = await applyAssignments(document, f, [{ fieldId: f[0].id, value: "London, United Kingdom", source: "llm" }]);
    expect(hidden.value).toBe("London, England, United Kingdom");
    expect(input.value).toBe("London, England, United Kingdom");
    expect(r.filled).toEqual([f[0].id]);
  });

  it("reports a miss when no result matches", async () => {
    const { hidden } = typeahead(["Berlin, Germany"]);
    const f = extractFields(document);
    const r = await applyAssignments(document, f, [{ fieldId: f[0].id, value: "Lagos, Nigeria", source: "llm" }]);
    expect(hidden.value).toBe("");
    expect(r.filled).toEqual([]);
  });
});

describe("snapshot of a plain field still works", () => {
  it("restores text", async () => {
    setBody(`<label for="a">City</label><input id="a" value="x">`);
    const f = extractFields(document)[0];
    const els = findElements(document, f.id);
    const snap = snapshotField(f, els);
    (els[0] as HTMLInputElement).value = "y";
    await restoreField(f, els, snap);
    expect((els[0] as HTMLInputElement).value).toBe("x");
  });
});

describe("legal statements are the candidate's to agree to", () => {
  const answering = (answers: Record<string, { value: string }>) => ({
    async matchFields(req: { user: string }) {
      const fields = JSON.parse(/<fields>\n([\s\S]*)\n<\/fields>/.exec(req.user)![1]) as Array<{ id: string; label: string }>;
      return { answers: fields.map((f) => ({ fieldId: f.id, values: null, origin: "inferred" as const, confidence: "high" as const, value: answers[f.label]?.value ?? null })) };
    },
  });

  it("never ticks consent, privacy or certification boxes, and lists them for the candidate", async () => {
    const { fillPage } = await import("../src/core/pipeline.ts");
    setBody(`<label><input type="checkbox" id="c1"> I have read and agree to the Privacy Policy *</label>
      <label><input type="checkbox" id="c2"> I certify that the information provided is true and complete</label>
      <fieldset><legend>We may use AI notetakers in interviews. Do you consent?</legend>
      <label><input type="radio" name="ai" value="Yes, I consent"> Yes, I consent</label><label><input type="radio" name="ai" value="No, I do not consent"> No, I do not consent</label></fieldset>
      <fieldset><legend>Willing to relocate?</legend><label><input type="radio" name="rel" value="Yes"> Yes</label><label><input type="radio" name="rel" value="No"> No</label></fieldset>`);
    const r = await fillPage(document, {
      profile: sampleProfile(),
      extras: [],
      llm: answering({
        "I have read and agree to the Privacy Policy": { value: "true" },
        "I certify that the information provided is true and complete": { value: "true" },
        "We may use AI notetakers in interviews. Do you consent?": { value: "Yes, I consent" },
        "Willing to relocate?": { value: "No" },
      }),
    });
    const checked = (sel: string) => (document.querySelector(sel) as HTMLInputElement).checked;
    expect([checked("#c1"), checked("#c2"), checked("input[name=ai]")]).toEqual([false, false, false]);
    expect(checked("input[name=rel][value=No]")).toBe(true);
    const needs = r.items.filter((i) => i.status === "needs").map((i) => i.label);
    expect(needs).toEqual(expect.arrayContaining(["I have read and agree to the Privacy Policy", "I certify that the information provided is true and complete", "We may use AI notetakers in interviews. Do you consent?"]));
  });
});

describe("legal statements asked as dropdowns", () => {
  it("counts a Yes/No dropdown that certifies the application as the candidate's to answer", async () => {
    const { isLegalStatement } = await import("../src/core/ruleMatcher.ts");
    setBody(`<label for="q">I certify that the information provided in this application is true and correct *</label><select id="q"><option value="">Select...</option><option>Yes</option><option>No</option></select>
      <label for="c">Country</label><select id="c"><option value="">Select...</option><option>France</option></select>`);
    expect(extractFields(document).map(isLegalStatement)).toEqual([true, false]);
  });
});

describe("Greenhouse: multi-select dropdown asking for all that apply", () => {
  async function load() {
    const { readFileSync } = await import("node:fs");
    const html = readFileSync(`${process.cwd()}/bench/fixtures/forms/portals/greenhouse-multi.html`, "utf8");
    setBody(/<body>([\s\S]*)<script>/.exec(html)![1]);
    new Function(/<script>([\s\S]*)<\/script>/.exec(html)![1])();
  }

  it("sees that it takes several choices and picks each one", async () => {
    await load();
    const f = extractFields(document).find((x) => x.kind === "combobox")!;
    expect(f.multiple).toBe(true);
    const r = await applyAssignments(document, [f], [{ fieldId: f.id, value: ["English", "Spanish"], all: true, source: "llm" }]);
    expect((document.getElementById("question_1-value") as HTMLInputElement).value).toBe("English, Spanish");
    expect(r.shown[f.id]).toBe("English, Spanish");
  });

  it("asks the model for every choice and keeps them all", async () => {
    const { responseToAssignments } = await import("../src/core/llmMatcher.ts");
    await load();
    const f = extractFields(document).find((x) => x.kind === "combobox")!;
    const a = responseToAssignments([f], { answers: [{ fieldId: f.id, value: "English", values: ["English", "Spanish"], origin: "cv", confidence: "high" }] });
    expect(a[0]).toMatchObject({ value: ["English", "Spanish"], all: true });
  });
});

describe("name-like fields that aren't the name", () => {
  it("leaves pronunciation and preferred-name fields alone", () => {
    setBody(`<label for="a">Name Pronunciation</label><input id="a"><label for="b">Name (phonetic)</label><input id="b"><label for="c">Name</label><input id="c">`);
    const a = matchByRules(extractFields(document), sampleProfile());
    expect(a.map((x) => x.value)).toEqual(["Ada Lovelace"]);
  });
});
