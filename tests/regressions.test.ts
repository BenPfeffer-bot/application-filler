// Regressions found by the debug run of 2026-11-22 (autoresearch/debug-261122-1636).
import { describe, expect, it } from "vitest";
import { comboDisplayValue, fillCombobox } from "../src/core/combobox.ts";
import { extractFields } from "../src/core/fields.ts";
import { applyAssignments, matchOption } from "../src/core/fill.ts";
import { yearsOfExperience } from "../src/core/profile.ts";
import { matchByRules } from "../src/core/ruleMatcher.ts";
import { mentions } from "../src/core/skills.ts";
import { stepChanged } from "../src/core/workday.ts";
import { sampleProfile, setBody } from "./helpers.ts";

const opts = (...l: string[]) => l.map((x, i) => ({ value: String(i + 1), label: x }));

describe("matchOption containment", () => {
  it("doesn't match a value inside another word", () => {
    expect(matchOption(opts("Australia", "Russian Federation", "Belarus"), "US")).toBeNull();
    expect(matchOption(opts("Yes", "No"), "Unknown")).toBeNull();
    expect(matchOption(opts("Romania", "Germany"), "Oman")).toBeNull();
  });
  it("still matches whole words either way", () => {
    expect(matchOption(opts("Bachelor of Science", "Master of Science"), "Master")?.label).toBe("Master of Science");
    expect(matchOption(opts("United Kingdom", "France"), "UK - United Kingdom")?.label).toBe("United Kingdom");
  });
  it("never picks an option whose label has no words", () => {
    expect(matchOption([{ value: "0", label: "--" }, ...opts("Yes", "No")], "Maybe")).toBeNull();
  });
});

describe("rules never put the candidate's details into someone else's field", () => {
  it("skips referrer, reference, emergency contact and school names", () => {
    const doc = setBody(`
      <label for="a">Name of referrer</label><input id="a">
      <label for="b">Referrer email</label><input id="b" type="email">
      <label for="c">Emergency contact phone</label><input id="c" type="tel">
      <label for="d">Name of college</label><input id="d">
      <label for="e">Reference email</label><input id="e" type="email">
      <label for="f">Full name</label><input id="f">
      <label for="g">Email</label><input id="g" type="email">`);
    const fields = extractFields(doc);
    const labels = matchByRules(fields, sampleProfile()).map((a) => fields.find((f) => f.id === a.fieldId)!.label);
    expect(labels).toEqual(["Full name", "Email"]);
  });
});

describe("field extraction", () => {
  it("keeps separate groups of unnamed radios", () => {
    const doc = setBody(`
      <fieldset><legend>Q1</legend><label><input type="radio" value="y">Yes</label><label><input type="radio" value="n">No</label></fieldset>
      <fieldset><legend>Q2</legend><label><input type="radio" value="y">Yes</label></fieldset>`);
    const radios = extractFields(doc).filter((f) => f.kind === "radio");
    expect(radios.map((f) => [f.label, f.options!.length])).toEqual([["Q1", 2], ["Q2", 1]]);
  });

  it("drops ids left by an earlier extraction so a stale element is never filled", async () => {
    const doc = setBody(`<label for="a">Notes A</label><input id="a"><label for="b">Notes B</label><input id="b">`);
    extractFields(doc);
    (doc.getElementById("a") as HTMLInputElement).disabled = true;
    const fields = extractFields(doc);
    await applyAssignments(doc, fields, [{ fieldId: fields[0].id, value: "hello", source: "llm" }]);
    expect((doc.getElementById("a") as HTMLInputElement).value).toBe("");
    expect((doc.getElementById("b") as HTMLInputElement).value).toBe("hello");
  });
});

describe("fill verification", () => {
  it("reports a value the input rejects as skipped, not filled", async () => {
    const doc = setBody(`<label for="n">Years</label><input id="n" type="number">`);
    const fields = extractFields(doc);
    const r = await applyAssignments(doc, fields, [{ fieldId: fields[0].id, value: "5+", source: "llm" }]);
    expect(r.filled).toEqual([]);
    expect(r.skipped[0].reason).toMatch(/didn't accept/);
  });

  it("a custom dropdown that kept its old value doesn't count as filled", async () => {
    setBody(`<div class="select-container"><div class="select__single-value">Master</div><input role="combobox" id="c" aria-controls="lb"></div>
      <div id="lb"><div role="option">Master of Science</div><div role="option">Bachelor of Science</div></div>`);
    expect(await fillCombobox(document.getElementById("c")!, "Master of Science", matchOption)).toBeNull();
  }, 15000);
});

describe("dropdown placeholders", () => {
  it.each(["Please select", "Please choose...", "Bitte wählen", "Seleccione una opción", "Selecione uma opção", "Kies een optie", "Select One"])("%s is blank", (t) => {
    setBody(`<button aria-haspopup="listbox" id="x">${t}</button>`);
    expect(comboDisplayValue(document.getElementById("x")!)).toBe("");
  });
});

describe("honest numbers", () => {
  it("total years round down", () => {
    const p = sampleProfile();
    p.experience = [{ title: null, company: null, location: null, startDate: "2020-01", endDate: "2024-07", current: false, type: "job", description: null }];
    expect(yearsOfExperience(p, new Date("2026-01-01"))).toBe(4);
  });
  it("R&D isn't R experience", () => {
    expect(mentions("Led the R&D team", "R")).toBe(false);
    expect(mentions("Analysis in R and Python", "R")).toBe(true);
  });
});

describe("Workday step watcher", () => {
  it("sees a move between two steps with the same name", () => {
    expect(stepChanged({ name: "Application Questions", index: 3, total: 6 }, { name: "Application Questions", index: 4, total: 6 })).toBe(true);
    expect(stepChanged({ name: "My Information", index: 2, total: 6 }, { name: "My Information", index: 2, total: 6 })).toBe(false);
    expect(stepChanged({ name: "My Information", index: 2, total: 6 }, null)).toBe(false);
  });
});
