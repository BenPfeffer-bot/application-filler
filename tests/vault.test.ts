import { describe, expect, it } from "vitest";
import { normalizeQuestion, type Answer } from "../src/core/answers.ts";
import { answerKey } from "../src/core/eligibility.ts";
import { extractFields, type FieldDescriptor } from "../src/core/fields.ts";
import { blockFields, entriesFor, fieldCategory, type Vault } from "../src/core/vault.ts";
import { sampleProfile, setBody } from "./helpers.ts";

const field = (p: Partial<FieldDescriptor>): FieldDescriptor => ({
  id: "f0", kind: "text", label: "", name: "", placeholder: "", autocomplete: "", required: false, section: "", currentValue: "", ...p,
});
const empty: Vault = { addresses: [], emails: [], phones: [], names: [] };
const answer = (question: string, a: string): Answer => ({ question, key: normalizeQuestion(question), answer: a, source: "learned", lastUsed: 0, count: 1 });

const profile = sampleProfile();
profile.location = { addressLine: "37 avenue de la Belle Gabrielle", city: "Nogent-sur-Marne", region: null, postalCode: "94130", country: "France" };

const vault: Vault = {
  addresses: [{ id: "a1", label: "London flat", line1: "11 Commercial Street", line2: "Apartment 45", postalCode: "E1 6LW", city: "London", region: "", country: "United Kingdom" }],
  emails: [{ id: "e1", value: "ada.work@example.com" }],
  phones: [{ id: "p1", value: "+33 6 12 34 56 78" }],
  names: [{ id: "n1", first: "Augusta Ada", middle: "", last: "King" }],
};

describe("fieldCategory", () => {
  it("recognises address parts, in English and French", () => {
    const cat = (label: string, extra: Partial<FieldDescriptor> = {}) => fieldCategory(field({ label, ...extra }));
    expect(cat("Address Line 1")).toEqual({ category: "address", part: "line1" });
    expect(cat("Address Line 2")).toEqual({ category: "address", part: "line2" });
    expect(cat("Postal Code")).toEqual({ category: "address", part: "postalCode" });
    expect(cat("Code postal")).toEqual({ category: "address", part: "postalCode" });
    expect(cat("Ville")).toEqual({ category: "address", part: "city" });
    expect(cat("State/Province/Region")).toEqual({ category: "address", part: "region" });
    expect(cat("Country", { kind: "select" })).toEqual({ category: "address", part: "country" });
    expect(cat("Street", { autocomplete: "street-address" })).toEqual({ category: "address", part: "line1" });
  });

  it("recognises names, emails and phones", () => {
    expect(fieldCategory(field({ label: "First name" }))).toEqual({ category: "name", part: "first" });
    expect(fieldCategory(field({ label: "Family Name" }))).toEqual({ category: "name", part: "last" });
    expect(fieldCategory(field({ label: "Full name" }))).toEqual({ category: "name", part: "full" });
    expect(fieldCategory(field({ kind: "email", label: "Email" }))).toEqual({ category: "email" });
    expect(fieldCategory(field({ kind: "tel", label: "Mobile" }))).toEqual({ category: "phone" });
  });

  it("keeps questions about other people, countries of work and phone codes out", () => {
    expect(fieldCategory(field({ label: "Referrer email" })).category).toBe("other");
    expect(fieldCategory(field({ label: "Emergency contact phone" })).category).toBe("other");
    expect(fieldCategory(field({ label: "Country Phone Code", kind: "select" })).category).toBe("other");
    expect(fieldCategory(field({ label: "Which country are you applying to work in?", kind: "select" })).category).toBe("other");
    expect(fieldCategory(field({ label: "Country of citizenship", kind: "select" })).category).toBe("other");
    expect(fieldCategory(field({ label: "Email address of your manager" })).category).toBe("other");
  });
});

describe("entriesFor", () => {
  it("lists the CV address first, then saved ones, with every part", () => {
    const r = entriesFor(field({ label: "Address Line 1" }), profile, vault, []);
    expect(r.category).toBe("address");
    expect(r.entries.map((e) => [e.title, e.origin])).toEqual([
      ["37 avenue de la Belle Gabrielle", "cv"],
      ["11 Commercial Street", "saved"],
    ]);
    expect(r.entries[0].subtitle).toBe("94130 Nogent-sur-Marne, France");
    expect(r.entries[1].values).toMatchObject({ line1: "11 Commercial Street", line2: "Apartment 45", postalCode: "E1 6LW", city: "London", country: "United Kingdom" });
  });

  it("lists every email and phone, without duplicates", () => {
    expect(entriesFor(field({ kind: "email", label: "Email" }), profile, { ...vault, emails: [...vault.emails, { id: "e2", value: "ada@example.com" }] }, []).entries.map((e) => e.values.value)).toEqual([
      "ada@example.com",
      "ada.work@example.com",
    ]);
    expect(entriesFor(field({ kind: "tel", label: "Phone" }), profile, vault, []).entries.map((e) => e.values.value)).toEqual(["+44 20 5550 0101", "+33 6 12 34 56 78"]);
  });

  it("lists name variants with their parts", () => {
    const r = entriesFor(field({ label: "First name" }), profile, vault, []);
    expect(r.entries.map((e) => e.title)).toEqual(["Ada Lovelace", "Augusta Ada King"]);
    expect(r.entries[1].values).toMatchObject({ first: "Augusta Ada", last: "King", full: "Augusta Ada King" });
  });

  it("offers past answers to the same or a similar question", () => {
    const answers = [answer("Willing to relocate", "Yes, within Europe"), answer("Are you willing to relocate to London?", "No"), answer("Notice period", "2 weeks")];
    const r = entriesFor(field({ label: "Are you willing to relocate?" }), profile, empty, answers);
    expect(r.category).toBe("other");
    expect(r.entries.map((e) => e.values.value)).toEqual(["Yes, within Europe", "No"]);
  });

  it("offers only answers a choice field can take", () => {
    const options = [{ value: "", label: "Select…" }, { value: "y", label: "Yes" }, { value: "n", label: "No" }];
    const r = entriesFor(field({ kind: "select", label: "Willing to relocate?", options }), profile, empty, [answer("Willing to relocate", "Yes, within Europe"), answer("Relocate", "No")]);
    expect(r.entries.map((e) => e.values.value)).toEqual(["No"]);
  });

  it("drafts open questions and offers nothing for legal statements", () => {
    expect(entriesFor(field({ kind: "textarea", label: "Why do you want to work here?" }), profile, empty, []).category).toBe("draft");
    expect(entriesFor(field({ kind: "checkbox", label: "I agree to the privacy policy" }), profile, empty, []).entries).toEqual([]);
  });
});

describe("blockFields", () => {
  it("finds the address block around the focused field, one field per part", () => {
    setBody(`<form><h3>Contact</h3><label for="em">Email</label><input id="em" type="email">
      <section id="addr"><label for="c">Country</label><select id="c"><option value="">Select</option><option>France</option><option>United Kingdom</option></select>
      <label for="a1">Address Line 1</label><input id="a1"><label for="a2">Address Line 2</label><input id="a2">
      <label for="city">City</label><input id="city"><label for="pc">Postal Code</label><input id="pc"></section>
      <section><h3>Referee</h3><label for="rc">Referee city</label><input id="rc"></section></form>`);
    const fields = extractFields(document);
    const a1 = fields.find((f) => f.label === "Address Line 1")!;
    const block = blockFields(document, fields, a1.id, "address");
    expect(Object.fromEntries(Object.entries(block).map(([part, f]) => [part, f.label]))).toEqual({
      country: "Country",
      line1: "Address Line 1",
      line2: "Address Line 2",
      city: "City",
      postalCode: "Postal Code",
    });
  });

  it("finds first and last name together", () => {
    setBody(`<div><label for="f">First name</label><input id="f"><label for="l">Last name</label><input id="l"></div><div><label for="e">Email</label><input id="e" type="email"></div>`);
    const fields = extractFields(document);
    const block = blockFields(document, fields, fields[0].id, "name");
    expect(Object.keys(block)).toEqual(["first", "last"]);
  });
});

describe("entriesFor: sensitive questions", () => {
  it("uses only saved, never learned, answers for demographic questions", () => {
    const learned = { ...answer("Gender", "Woman"), source: "learned" as const };
    const saved = { ...answer("Gender", "Woman"), source: "saved" as const };
    expect(entriesFor(field({ label: "Gender" }), profile, empty, [learned]).entries).toEqual([]);
    expect(entriesFor(field({ label: "Gender" }), profile, empty, [saved]).entries.map((e) => e.values.value)).toEqual(["Woman"]);
  });
});

describe("entriesFor: eligibility and employer questions", () => {
  const US = "Are you authorized to work in the US?";
  const stored = (question: string, value: string, p: Partial<Answer> = {}): Answer => ({ ...answer(question, value), key: answerKey(question), ...p });
  const offered = (f: Partial<FieldDescriptor>, answers: Answer[]) => entriesFor(field(f), profile, empty, answers).entries.map((e) => e.values.value);

  it("offers neither answers awaiting confirmation nor learned employer answers", () => {
    expect(offered({ label: US }, [stored(US, "No", { needsConfirm: true }), stored(US, "Yes", { source: "saved", needsConfirm: true })])).toEqual([]);
    const worked = "Have you previously worked for us?";
    expect(offered({ label: worked }, [stored(worked, "Yes")])).toEqual([]);
    expect(offered({ label: worked }, [stored(worked, "No", { source: "saved" })])).toEqual(["No"]);
  });

  it("offers an eligibility field only answers about its place, and Settings answers naming none", () => {
    const generic = "Are you authorized to work in the country of the job?";
    const answers = [
      stored(US, "us"),
      stored("Are you authorized to work in the UK?", "uk", { source: "saved" }),
      stored("Are you authorized to work in this country?", "no place, learned"),
      stored(generic, "no place, saved", { source: "saved" }),
    ];
    expect(offered({ label: US }, answers)).toEqual(["us", "no place, saved"]);
    expect(offered({ label: "Are you authorized to work in the United Kingdom?" }, answers)).toContain("uk");
    expect(offered({ label: "Are you authorized to work in the United Kingdom?" }, answers)).not.toContain("us");
    expect(offered({ label: "Are you authorized to work in France?" }, answers)).toEqual(["no place, saved"]);
    expect(offered({ label: "Are you authorized to work?" }, answers)).toEqual(["no place, saved"]);
  });

  it("reads the place from the section, the options or a placeholder used as the label", () => {
    const answers = [stored(US, "Yes")];
    expect(offered({ label: "Are you authorized to work?", section: "United States" }, answers)).toEqual(["Yes"]);
    expect(offered({ label: "", placeholder: US }, answers)).toEqual(["Yes"]);
    const options = [{ value: "y", label: "Yes" }, { value: "n", label: "No, not in the United States" }];
    expect(offered({ kind: "select", label: "Are you authorized to work?", options }, answers)).toEqual(["Yes"]);
  });

  it("never answers an eligibility field from the CV or the saved addresses", () => {
    const label = "In which country do you have the right to work?";
    expect(entriesFor(field({ kind: "select", label, options: [{ value: "FR", label: "France" }, { value: "GB", label: "United Kingdom" }] }), profile, vault, [])).toEqual({ category: "other", entries: [] });
    expect(entriesFor(field({ label }), profile, vault, []).entries).toEqual([]);
  });
});

describe("entriesFor: what a page can make it do", () => {
  it("never answers an employer field from the CV", () => {
    const label = "Current employer / have you worked for us before?";
    expect(entriesFor(field({ label }), profile, vault, []).entries).toEqual([]);
    expect(entriesFor(field({ label: "In which city have you worked for us?" }), profile, vault, []).entries).toEqual([]);
    const saved: Answer = { ...answer(label, "No"), key: answerKey(label), source: "saved" };
    expect(entriesFor(field({ label }), profile, vault, [saved]).entries.map((e) => e.values.value)).toEqual(["No"]);
  });

  it("reads a label of 19,000 spaces in under 20 ms", () => {
    const label = `a${" ".repeat(19_000)}x`;
    entriesFor(field({ label: "Are you authorized to work in France?" }), profile, vault, []); // builds the tables
    const times = Array.from({ length: 5 }, () => {
      const t = performance.now();
      entriesFor(field({ label }), profile, vault, []);
      return performance.now() - t;
    });
    expect(Math.min(...times)).toBeLessThan(20);
  });
});

// Security fix wave, L7: the list reads a stored knockout answer the way the Fill does. Fails on 6e6c685.
describe("entriesFor: negated wording (L7, audit P5)", () => {
  const yn = [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }];
  const SPONSOR = "Will you now or in the future require visa sponsorship?";
  const FELONY = "Have you ever been convicted of a felony?";
  const UK = "Are you legally authorized to work in the United Kingdom?";
  const stored = [
    { ...answer(SPONSOR, "No"), key: answerKey(SPONSOR), source: "saved" as const },
    { ...answer(FELONY, "No"), key: answerKey(FELONY), source: "saved" as const },
    { ...answer(UK, "Yes"), key: answerKey(UK), source: "saved" as const },
  ];
  const offered = (label: string) => entriesFor(field({ kind: "radio", label, options: yn }), profile, empty, stored).entries.map((e) => e.title);

  it("offers no stored answer when the question is asked the other way round", () => {
    expect(offered("Will you NOT require visa sponsorship?")).toEqual([]);
    expect(offered("Is it false that you will require visa sponsorship?")).toEqual([]);
    expect(offered("Have you never been convicted of a felony?")).toEqual([]);
    expect(offered("Are you NOT legally authorized to work in the United Kingdom?")).toEqual([]);
  });

  it("still offers it for the same question, and nothing for other places or readings", () => {
    expect(offered(SPONSOR)).toEqual(["No"]);
    expect(offered(FELONY)).toEqual(["No"]);
    expect(offered(UK)).toEqual(["Yes"]);
    expect(offered("Are you legally authorized to work in the United States?")).toEqual([]);
    expect(offered("Will you be able to work without visa sponsorship?")).toEqual([]);
  });

  it("works by the reading, not the labels: any yes/no question asked the other way round", () => {
    const relocate = [{ ...answer("Are you willing to relocate?", "Yes"), key: answerKey("Are you willing to relocate?") }];
    const ask = (label: string) => entriesFor(field({ kind: "radio", label, options: yn }), profile, empty, relocate).entries.map((e) => e.title);
    expect(ask("Are you willing to relocate?")).toEqual(["Yes"]);
    expect(ask("Are you not willing to relocate?")).toEqual([]);
  });
});
