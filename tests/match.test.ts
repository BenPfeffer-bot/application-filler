import { describe, expect, it } from "vitest";
import { matchChoice, norm } from "../src/core/match.ts";
import { countryCode, placesIn } from "../src/core/places.ts";

const opts = (labels: string[]) => labels.map((label) => ({ value: label, label }));
function pick(labels: string[], value: string, o?: { safeOnly?: boolean; anyOrder?: boolean }): string {
  const r = matchChoice(opts(labels), value, o);
  return typeof r === "string" ? r : `${r.option.label}/${r.grade}`;
}

describe("matchChoice", () => {
  it("never takes a first prefix and never matches a country by containment", () => {
    expect(pick(["United States Minor Outlying Islands", "United States of America"], "United States")).toBe("United States of America/synonym");
    expect(pick(["United States Minor Outlying Islands", "Canada"], "United States")).toBe("none");
    expect(pick(["Norway", "Sweden"], "No")).toBe("none");
    expect(pick(["Yes", "No"], "Norway")).toBe("none");
    expect(pick(["Russia"], "US")).toBe("none");
  });

  it("reads two-letter codes only in a list of codes", () => {
    expect(pick(["NO", "SE", "DK", "FI", "US"], "Sweden")).toBe("SE/synonym");
  });

  it("uses reviewed synonym families", () => {
    expect(pick(["Oui", "Non"], "Yes")).toBe("Oui/synonym");
    expect(pick(["Master of Science", "Doctorate"], "PhD")).toBe("Doctorate/synonym");
    expect(pick(["BA", "BSc"], "Bachelor's")).toBe("none");
  });

  it("allows one unique containment, flagged as contained", () => {
    expect(pick(["Bachelor's or equivalent", "Master's"], "Bachelor's")).toBe("Bachelor's or equivalent/contained");
    expect(pick(["Yes, I am authorized", "No"], "Yes")).toBe("Yes, I am authorized/contained");
    expect(pick(["Yes, I am authorized", "No"], "Yes", { safeOnly: true })).toBe("none");
    expect(pick(["London, England, United Kingdom", "London, Ontario, Canada"], "London, United Kingdom", { anyOrder: true })).toBe(
      "London, England, United Kingdom/contained",
    );
    expect(pick(["London, England, United Kingdom", "London, Ontario, Canada"], "London, United Kingdom")).toBe("none");
  });

  it("is ambiguous when two candidates share the first level that has any", () => {
    expect(pick(["Master of Science", "Master of Arts"], "Master")).toBe("ambiguous");
    expect(pick(["United States", "Canada", "United States"], "United States")).toBe("ambiguous");
  });

  it("ignores placeholders", () => {
    expect(matchChoice([{ value: "", label: "Select..." }, { value: "x", label: "Yes" }], "Select...")).toBe("none");
  });

  it("counts a native select's repeated option once, but different values are ambiguous", () => {
    const same = [{ value: "us", label: "United States" }, { value: "ca", label: "Canada" }, { value: "us", label: "United States" }];
    const r = matchChoice(same, "United States");
    expect(typeof r === "object" && r.option.value).toBe("us");
    const diff = [{ value: "us1", label: "United States" }, { value: "us2", label: "United States" }];
    expect(matchChoice(diff, "United States")).toBe("ambiguous");
  });

  it("matches exact value before label", () => {
    const r = matchChoice([{ value: "uk", label: "United Kingdom" }], "uk");
    expect(typeof r === "object" && r.grade).toBe("exact");
  });

  it("norm folds case, accents and punctuation", () => {
    expect(norm("  Sí, Ça va!! ")).toBe("si ca va");
  });
});

describe("places", () => {
  it("maps full names and aliases to codes", () => {
    expect(countryCode("United States")).toBe("US");
    expect(countryCode("U.S.A.")).toBe("US");
    expect(countryCode("Great Britain")).toBe("GB");
    expect(countryCode("Allemagne")).toBe("DE");
    expect(countryCode("Czech Republic")).toBe("CZ");
    expect(countryCode("European Union")).toBe("EU");
    expect(countryCode("UK")).toBe("GB");
    expect(countryCode("EU")).toBe("EU");
    expect(countryCode("No")).toBeNull();
    expect(countryCode("US")).toBeNull();
  });
  it("finds places before lower-casing", () => {
    expect(placesIn("Authorized to work in the US?")).toEqual(["US"]);
    expect(placesIn("Do you have the right to work in the UK or Germany?")).toEqual(["DE", "GB"]);
    expect(placesIn("Did you work for us?")).toEqual([]);
    expect(placesIn("HAVE YOU WORKED FOR US?")).toEqual([]);
    expect(placesIn("Sponsorship for H-1B")).toEqual(["US"]);
  });
});
