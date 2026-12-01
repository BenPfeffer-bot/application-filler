import { describe, expect, it, vi } from "vitest";
import { extractFields, findElements } from "../src/core/fields.ts";
import { applyAssignments, matchOption } from "../src/core/fill.ts";
import { buildMatchRequest, responseToAssignments } from "../src/core/llmMatcher.ts";
import { fillPage } from "../src/core/pipeline.ts";
import { yearsOfExperience } from "../src/core/profile.ts";
import { matchByRules } from "../src/core/ruleMatcher.ts";
import { sampleProfile, setBody } from "./helpers.ts";

const byLabel = (doc: Document, label: string) => extractFields(doc).find((f) => f.label === label);

describe("extractFields label resolution", () => {
  it("resolves label[for], wrapping label, aria-labelledby, table cells, siblings and placeholders", () => {
    const doc = setBody(`
      <label for="a">First name *</label><input id="a">
      <label>Email <input id="b" type="email"></label>
      <span id="lbl">Phone number</span><input aria-labelledby="lbl" type="tel">
      <table><tr><td>City</td><td><input id="c"></td></tr></table>
      <div><span>Postal code</span><input id="d"></div>
      <input placeholder="LinkedIn URL">
    `);
    const labels = extractFields(doc).map((f) => f.label);
    expect(labels).toEqual(["First name", "Email", "Phone number", "City", "Postal code", "LinkedIn URL"]);
  });

  it("groups radios under the fieldset legend and lists their options", () => {
    const doc = setBody(`
      <fieldset><legend>Will you require sponsorship?</legend>
        <label><input type="radio" name="sp" value="y"> Yes</label>
        <label><input type="radio" name="sp" value="n"> No</label>
      </fieldset>`);
    const [f] = extractFields(doc);
    expect(f.kind).toBe("radio");
    expect(f.label).toBe("Will you require sponsorship?");
    expect(f.options).toEqual([
      { value: "y", label: "Yes" },
      { value: "n", label: "No" },
    ]);
    expect(findElements(doc, f.id)).toHaveLength(2);
  });

  it("skips hidden and submit inputs, and treats a placeholder select option as blank", () => {
    const doc = setBody(`
      <input type="hidden" name="token"><input type="submit">
      <div style="display:none"><input name="ghost"></div>
      <label for="s">Country</label><select id="s"><option value="">Select…</option><option value="DE">Germany</option></select>`);
    const fields = extractFields(doc);
    expect(fields).toHaveLength(1);
    expect(fields[0]).toMatchObject({ kind: "select", label: "Country", currentValue: "" });
  });
});

describe("matchByRules", () => {
  it("fills core identity fields and leaves unrelated ones alone", () => {
    const doc = setBody(`
      <label for="a">First Name</label><input id="a">
      <label for="b">Last Name</label><input id="b">
      <label for="c">Company name</label><input id="c">
      <label for="d">E-mail</label><input id="d">
      <label for="e">LinkedIn Profile</label><input id="e">
      <label for="f">Phone</label><input id="f" value="already typed">`);
    const fields = extractFields(doc);
    const got = Object.fromEntries(matchByRules(fields, sampleProfile()).map((a) => [fields.find((f) => f.id === a.fieldId)!.label, a.value]));
    expect(got).toEqual({
      "First Name": "Ada",
      "Last Name": "Lovelace",
      "E-mail": "ada@example.com",
      "LinkedIn Profile": "https://linkedin.com/in/ada",
    });
  });
});

describe("fill", () => {
  it("matches options by value, label, yes/no synonyms and containment", () => {
    const opts = [
      { value: "", label: "Select…" },
      { value: "1", label: "Yes" },
      { value: "0", label: "No" },
      { value: "uk", label: "United Kingdom" },
    ];
    expect(matchOption(opts, "uk")?.value).toBe("uk");
    expect(matchOption(opts, "united kingdom")?.value).toBe("uk");
    expect(matchOption(opts, "true")?.value).toBe("1");
    expect(matchOption(opts, "Kingdom")?.value).toBe("uk");
    expect(matchOption(opts, "Narnia")).toBeNull();
  });

  it("fires input/change events so controlled inputs keep the value", async () => {
    const doc = setBody(`<label for="a">City</label><input id="a">`);
    const input = doc.getElementById("a") as HTMLInputElement;
    const onInput = vi.fn();
    input.addEventListener("input", onInput);
    const fields = extractFields(doc);
    const r = await applyAssignments(doc, fields, [{ fieldId: fields[0].id, value: "London", source: "rule" }]);
    expect(r.filled).toEqual([fields[0].id]);
    expect(input.value).toBe("London");
    expect(onInput).toHaveBeenCalled();
  });

  it("selects options, ticks radios and checkbox groups", async () => {
    const doc = setBody(`
      <label for="s">Country</label><select id="s"><option value="">--</option><option value="gb">United Kingdom</option></select>
      <fieldset><legend>Authorized?</legend><label><input type="radio" name="r" value="yes">Yes</label><label><input type="radio" name="r" value="no">No</label></fieldset>
      <fieldset><legend>Languages</legend><label><input type="checkbox" name="l" value="en">English</label><label><input type="checkbox" name="l" value="fr">French</label><label><input type="checkbox" name="l" value="de">German</label></fieldset>`);
    const fields = extractFields(doc);
    const [sel, radio, group] = fields;
    await applyAssignments(doc, fields, [
      { fieldId: sel.id, value: "United Kingdom", source: "llm" },
      { fieldId: radio.id, value: "Yes", source: "llm" },
      { fieldId: group.id, value: ["English", "German"], source: "llm" },
    ]);
    expect((doc.getElementById("s") as HTMLSelectElement).value).toBe("gb");
    expect((doc.querySelector('input[value="yes"]') as HTMLInputElement).checked).toBe(true);
    const checked = Array.from(doc.querySelectorAll<HTMLInputElement>('input[name="l"]:checked')).map((c) => c.value);
    expect(checked).toEqual(["en", "de"]);
  });
});

describe("llm matcher", () => {
  it("builds a request with the fields, profile and derived years", () => {
    const doc = setBody(`<label for="a">Years of experience</label><input id="a" type="number">`);
    const req = buildMatchRequest(extractFields(doc), sampleProfile(), [{ label: "Salary", value: "50000" }], new Date("2026-01-15"));
    expect(req.user).toContain('"label": "Years of experience"');
    expect(req.user).toContain('"yearsOfExperience":9');
    expect(req.user).toContain("Salary");
  });

  it("drops null answers and unknown field ids", () => {
    const doc = setBody(`<label for="a">Gender</label><input id="a"><label for="b">Notice</label><input id="b">`);
    const fields = extractFields(doc);
    const out = responseToAssignments(fields, {
      answers: [
        { fieldId: fields[0].id, value: null, values: null, origin: "answer" as const, confidence: "high" as const },
        { fieldId: fields[1].id, value: "2 weeks", values: null, origin: "answer" as const, confidence: "high" as const },
        { fieldId: "nope", value: "x", values: null, origin: "answer" as const, confidence: "high" as const },
      ],
    });
    expect(out).toEqual([{ fieldId: fields[1].id, value: "2 weeks", source: "llm", origin: "answer", confidence: "high" }]);
  });
});

describe("pipeline", () => {
  it("fills rule fields directly and sends only the rest to the LLM", async () => {
    const doc = setBody(`
      <label for="a">First name</label><input id="a">
      <label for="b">Notice period</label><input id="b">`);
    const matchFields = vi.fn(async (req: { user: string }) => {
      const sent = /<fields>[\s\S]*<\/fields>/.exec(req.user)![0]; // the page text (job posting) is sent separately
      expect(sent).toContain("Notice period");
      expect(sent).not.toContain("First name");
      return { answers: [{ fieldId: "f1", value: "1 month", values: null, origin: "answer" as const, confidence: "high" as const }] };
    });
    const r = await fillPage(doc, { profile: sampleProfile(), extras: [], llm: { matchFields } });
    expect(matchFields).toHaveBeenCalledOnce();
    expect(r).toMatchObject({ ruleCount: 1, llmCount: 1 });
    expect((doc.getElementById("a") as HTMLInputElement).value).toBe("Ada");
    expect((doc.getElementById("b") as HTMLInputElement).value).toBe("1 month");
  });

  it("still applies rule matches when the LLM call fails", async () => {
    const doc = setBody(`<label for="a">Email</label><input id="a"><label for="b">Other</label><input id="b">`);
    const r = await fillPage(doc, {
      profile: sampleProfile(),
      extras: [],
      llm: { matchFields: async () => Promise.reject(new Error("offline")) },
    });
    expect(r.error).toBe("offline");
    expect((doc.getElementById("a") as HTMLInputElement).value).toBe("ada@example.com");
  });
});

describe("profile helpers", () => {
  it("merges overlapping roles when counting years", () => {
    const p = sampleProfile();
    p.experience = [
      { title: null, company: null, location: null, startDate: "2018-01", endDate: "2021-01", current: false, type: "job", description: null },
      { title: null, company: null, location: null, startDate: "2020-01", endDate: "2024-01", current: false, type: "job", description: null },
    ];
    expect(yearsOfExperience(p, new Date("2026-01-01"))).toBe(6);
  });
});

it("byLabel helper finds nothing for missing labels", () => {
  expect(byLabel(setBody(`<input id="x">`), "nope")).toBeUndefined();
});

describe("loop regressions", () => {
  it("treats an unchecked single checkbox as blank so it can be filled", () => {
    const doc = setBody(`<label><input id="c" type="checkbox"> I currently work here</label>`);
    expect(extractFields(doc)[0]).toMatchObject({ kind: "checkbox", currentValue: "" });
  });

  it("does not fill a bare 'Company' label with the current employer by rule", () => {
    const doc = setBody(`<label for="a">Company</label><input id="a"><label for="b">Current company</label><input id="b">`);
    const fields = extractFields(doc);
    expect(matchByRules(fields, sampleProfile()).map((a) => a.fieldId)).toEqual([fields[1].id]);
  });

  it("drops LLM link suggestions that repeat a URL already used on the page", async () => {
    const { dedupeLinks } = await import("../src/core/pipeline.ts");
    const out = dedupeLinks([
      { fieldId: "f0", value: "https://github.com/ada", source: "rule" },
      { fieldId: "f1", value: "github.com/ada/", source: "llm" },
      { fieldId: "f2", value: "ada@example.com", source: "llm" },
    ]);
    expect(out.map((a) => a.fieldId)).toEqual(["f0", "f2"]);
  });
});
