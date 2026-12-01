// Which stored answer may fill an eligibility or employer question is decided in code, whatever Claude replies.
import { afterEach, describe, expect, it, vi } from "vitest";
import { answersForPrompt, promptAnswers, remembered, rememberTally, usableAnswers, type Answer, type PromptAnswer } from "../src/core/answers.ts";
import { buildDraftRequest } from "../src/core/drafts.ts";
import { answerKey, eligibilityKind, fieldClass, negation, questionClass } from "../src/core/eligibility.ts";
import { extractFields, type FieldDescriptor } from "../src/core/fields.ts";
import { buildMatchRequest, MatchResponseSchema, responseToAssignments, type MatchResponse } from "../src/core/llmMatcher.ts";
import { fillPage } from "../src/core/pipeline.ts";
import { buildReview, clearSession } from "../src/core/review.ts";
import { matchByRules } from "../src/core/ruleMatcher.ts";
import { showPanel } from "../src/ui/panel.ts";
import { sampleProfile, setBody } from "./helpers.ts";

type Reply = Partial<MatchResponse["answers"][number]>;

const YES_NO = [
  { value: "1", label: "Yes" },
  { value: "0", label: "No" },
];
const US_Q = "Are you legally authorized to work in the United States?";

const field = (label: string, extra: Partial<FieldDescriptor> = {}): FieldDescriptor => ({
  id: "f1",
  kind: "radio",
  label,
  name: "",
  placeholder: "",
  autocomplete: "",
  required: false,
  section: "",
  currentValue: "",
  options: YES_NO,
  ...extra,
});

const stored = (id: string, label: string, value: string, source: PromptAnswer["source"] = "saved"): PromptAnswer => ({ id, label, value, source });

const ANSWERS: PromptAnswer[] = [
  stored("us", "Authorized to work in the US", "No (German citizen, EU work rights only)"),
  stored("de", "Authorized to work in Germany", "Yes"),
  stored("any", "Requires visa sponsorship", "Yes, TN visa"),
  stored("learned", "Authorized to work in Canada?", "Yes", "learned"),
  stored("bare", "Do you need a visa?", "No", "learned"),
  stored("worked", "Have you worked here before?", "No"),
  stored("workedLearned", "Have you worked for us before?", "No", "learned"),
  stored("move", "Willing to relocate to the US", "Yes"),
];

/** The assignments for one reply to one field. */
function reply(f: FieldDescriptor, r: Reply, answers = ANSWERS, job: string | null = null) {
  const res: MatchResponse = { answers: [{ fieldId: f.id, value: null, values: null, origin: "answer", confidence: "high", ...r }] };
  return responseToAssignments([f], res, null, { answers, job });
}

describe("eligibility fields", () => {
  it("drops a reply that names no stored answer, or an unknown one", () => {
    expect(reply(field(US_Q), { value: "No" })).toEqual([]);
    expect(reply(field(US_Q), { value: "No", answerId: null })).toEqual([]);
    expect(reply(field(US_Q), { value: "No", answerId: "a99" })).toEqual([]);
  });

  it("drops every reply when the caller gives no stored answers", () => {
    const res: MatchResponse = { answers: [{ fieldId: "f1", value: "No", values: null, origin: "answer", confidence: "high", answerId: "us" }] };
    expect(responseToAssignments([field(US_Q)], res)).toEqual([]);
  });

  it("follows the table: same place fills, another place is dropped, no place is checked", () => {
    expect(reply(field(US_Q), { value: "No", answerId: "us" })).toMatchObject([{ value: "No", answerId: "us", use: "check" }]);
    expect(reply(field(US_Q), { value: "Yes", answerId: "de" })).toEqual([]);
    expect(reply(field("Will you require sponsorship?"), { value: "Yes", answerId: "any" })).toMatchObject([{ value: "Yes", answerId: "any", use: "check" }]);
    expect(reply(field("Are you authorized to work in Canada?"), { value: "Yes", answerId: "learned" })).toMatchObject([{ use: "check" }]);
    expect(reply(field(US_Q), { value: "Yes", answerId: "learned" })).toEqual([]);
    expect(reply(field("Do you require a visa?"), { value: "No", answerId: "bare" })).toEqual([]);
  });

  it("takes the place from the section, the options or the job when the label names none", () => {
    const q = "Are you authorized to work in the country of this role?";
    expect(reply(field(q), { value: "No", answerId: "us" })).toEqual([]);
    expect(reply(field(q), { value: "No", answerId: "us" }, ANSWERS, "US")).toMatchObject([{ use: "check" }]);
    expect(reply(field(q), { value: "No", answerId: "us" }, ANSWERS, "CA")).toEqual([]);
    expect(reply(field(q, { section: "United States" }), { value: "No", answerId: "us" })).toMatchObject([{ use: "check" }]);
  });

  it("reads a question given only as a placeholder", () => {
    const f = field("", { kind: "text", options: undefined, placeholder: US_Q });
    expect(reply(f, { value: "No", origin: "cv" })).toEqual([]);
    expect(reply(f, { value: "No", answerId: "us" })).toMatchObject([{ use: "check" }]);
  });

  it.each(["cv", "inferred"] as const)("drops a reply of origin %s without a permitted id", (origin) => {
    expect(reply(field(US_Q), { value: "Yes", origin })).toEqual([]);
    expect(reply(field(US_Q), { value: "Yes", origin, answerId: "de" })).toEqual([]);
    expect(reply(field(US_Q), { value: "No", origin, answerId: "us" })).toMatchObject([{ use: "check" }]);
  });

  it("is never answered from a stored answer to another kind of question", () => {
    // Both are about the US, but being willing to move there is not being allowed to work there.
    expect(reply(field(US_Q), { value: "Yes", answerId: "move" })).toEqual([]);
    expect(reply(field("Will you require sponsorship?"), { value: "No", answerId: "worked" })).toEqual([]);
  });

  it.each([
    ["text", undefined],
    ["checkbox", undefined],
    ["select", YES_NO],
    ["combobox", undefined],
    ["checkboxGroup", YES_NO],
  ] as const)("holds for a %s", (kind, options) => {
    const f = field(US_Q, { kind, options: options && [...options] });
    const value = kind === "checkbox" ? "false" : "No";
    expect(reply(f, { value, values: [value], answerId: "us" })).toMatchObject([{ answerId: "us", use: "check" }]);
    expect(reply(f, { value, values: [value], answerId: "de" })).toEqual([]);
    expect(reply(f, { value, values: [value], origin: "cv" })).toEqual([]);
  });

  it("holds for a dropdown that takes several choices", () => {
    const f = field(US_Q, { kind: "combobox", multiple: true });
    expect(reply(f, { value: "No", values: ["No"], answerId: "us" })).toMatchObject([{ value: ["No"], all: true, use: "check" }]);
    expect(reply(f, { value: "No", values: ["No"] })).toEqual([]);
    expect(reply(f, { value: "No", values: ["No", "Yes"], answerId: "us" })).toEqual([]);
  });
});

describe("a reply that contradicts the stored answer", () => {
  const q = (o: Partial<FieldDescriptor> = {}) => field(US_Q, o);
  it("is dropped when the stored answer starts with the other of Yes and No", () => {
    expect(reply(q(), { value: "Yes", answerId: "us" })).toEqual([]);
    expect(reply(q(), { value: "1", answerId: "us" })).toEqual([]); // the option's value
    expect(reply(q(), { value: "true", answerId: "us" })).toEqual([]);
    expect(reply(q({ options: [{ value: "Oui", label: "Oui" }, { value: "Non", label: "Non" }] }), { value: "Oui", answerId: "us" })).toEqual([]);
    expect(reply(q({ options: [{ value: "Oui", label: "Oui" }, { value: "Non", label: "Non" }] }), { value: "Non", answerId: "us" })).toHaveLength(1);
    expect(reply(q({ kind: "checkbox", options: undefined }), { value: "true", answerId: "us" })).toEqual([]);
    expect(reply(q({ kind: "checkboxGroup" }), { value: null, values: ["Yes"], answerId: "us" })).toEqual([]);
    expect(reply(q({ kind: "combobox", options: undefined }), { value: "Yes", values: ["Oui"], answerId: "us" })).toEqual([]);
    expect(reply(q({ kind: "combobox", options: undefined }), { value: "No", values: ["Yes"], answerId: "us" })).toEqual([]);
  });

  it.each(["checked", "on", "true", "Yes", "I am"])("is read as the filler reads a tick box: %s", (value) => {
    const box = field("I am authorized to work in the US", { kind: "checkbox", options: undefined });
    expect(reply(box, { value, answerId: "us" })).toEqual([]);
    expect(reply(field("Open to moving?", { kind: "checkbox", options: undefined }), { value })).toEqual([]);
  });

  it("is read from its first word, like the stored answer", () => {
    const options = ["Yes I am authorized", "No I am not"].map((label) => ({ value: label, label }));
    expect(reply(q({ options }), { value: "Yes I am authorized", answerId: "us" })).toEqual([]);
    expect(reply(q({ options }), { value: "No I am not", answerId: "us" })).toHaveLength(1);
    expect(reply(q({ kind: "text", options: undefined }), { value: "Yes I am authorized", answerId: "us" })).toEqual([]);
    expect(reply(field("Open to moving?", { options }), { value: "Yes I am authorized" })).toEqual([]);
    expect(reply(field("Background", { options: [{ value: "Non-profit", label: "Non-profit" }] }), { value: "Non-profit" })).toHaveLength(1);
  });

  it("is kept when they agree, or when neither can be told", () => {
    expect(reply(field("Will you require sponsorship?"), { value: "Yes", answerId: "any" })).toHaveLength(1);
    expect(reply(q(), { value: "0", answerId: "us" })).toHaveLength(1);
    const options = ["I will require sponsorship to work in the US", "I will not require sponsorship to work in the US"].map((label) => ({ value: label, label }));
    expect(reply(field("Immigration sponsorship", { options }), { value: options[0].label, answerId: "any" })).toMatchObject([{ use: "check" }]);
  });
});

describe("the place of the option chosen", () => {
  const US_ANSWER = [stored("us", "Authorized to work in the US", "Yes"), stored("bare", "Legally authorized to work", "Yes")];
  const countries = ["United States", "Germany", "France"].map((label) => ({ value: label.slice(0, 2), label }));
  const Q = "In which countries are you authorized to work?";
  const run = (f: FieldDescriptor, r: Reply, answerId = "us", job: string | null = "US") => reply(f, { ...r, answerId }, US_ANSWER, job);

  it("must be among the places the answer is about", () => {
    const group = field(Q, { kind: "checkboxGroup", options: countries });
    expect(run(group, { values: ["United States", "Germany"] })).toEqual([]);
    expect(run(group, { values: ["United States"] })).toMatchObject([{ use: "check" }]);
    for (const kind of ["select", "radio"] as const) {
      const f = field("Country where you have work authorization", { kind, options: countries });
      expect(run(f, { value: "Germany" })).toEqual([]);
      expect(run(f, { value: "Ge" })).toEqual([]); // the option's value
      expect(run(f, { value: "United States" })).toMatchObject([{ use: "check" }]);
    }
    const multi = field(Q, { kind: "combobox", multiple: true, options: countries });
    expect(run(multi, { value: "United States", values: ["United States", "Germany"] })).toEqual([]);
    expect(run(multi, { value: "United States", values: ["United States"] })).toHaveLength(1);
  });

  it("is read from unlisted search terms, free text and country codes too", () => {
    const open = field(Q, { kind: "combobox", options: undefined });
    expect(run(open, { value: "United States", values: ["Germany"] })).toEqual([]);
    expect(run(open, { value: "United States", values: ["USA"] })).toHaveLength(1);
    expect(run(open, { value: "germany" })).toEqual([]);
    const text = field(Q, { kind: "text", options: undefined });
    expect(run(text, { value: "United States and Germany" })).toEqual([]);
    expect(run(text, { value: "United States" })).toHaveLength(1);
    const codes = ["US", "DE", "FR", "GB", "NO"].map((label) => ({ value: label, label }));
    expect(run(field(Q, { kind: "select", options: codes }), { value: "DE" })).toEqual([]);
    expect(run(field(Q, { kind: "select", options: codes }), { value: "US" })).toHaveLength(1);
  });

  it("is read from lower-case names in a longer text", () => {
    const text = field(Q, { kind: "text", options: undefined });
    expect(run(text, { value: "united states and germany" })).toEqual([]);
    expect(run(text, { value: "united states" })).toHaveLength(1);
  });

  it("is not Namibia in an option that doesn't apply", () => {
    const options = ["United States", "Germany", "NA", "N/A"].map((label) => ({ value: label, label }));
    const f = field(Q, { kind: "select", options });
    for (const value of ["NA", "N/A"]) expect(run(f, { value })).toHaveLength(1);
    const codes = ["US", "DE", "FR", "GB", "NA"].map((label) => ({ value: label, label }));
    expect(run(field(Q, { kind: "select", options: codes }), { value: "NA" })).toEqual([]);
  });

  it("must be the question's own place when the saved answer names none", () => {
    const f = field(Q, { kind: "select", options: countries });
    expect(run(f, { value: "Germany" }, "bare")).toEqual([]);
    expect(run(f, { value: "United States" }, "bare")).toMatchObject([{ use: "check" }]);
    expect(run(f, { value: "United States" }, "bare", null)).toEqual([]);
  });

  it("is not read into Yes and No", () => {
    const f = field(US_Q, { options: ["YES", "NO"].map((label) => ({ value: label, label })) });
    expect(reply(f, { value: "NO", answerId: "us" })).toMatchObject([{ value: "NO", use: "check" }]);
  });
});

describe("the kind of eligibility question", () => {
  const KINDS: Array<[string, ReturnType<typeof eligibilityKind>]> = [
    // English, and the bench personas' Settings
    ["Are you legally authorized to work in the United States?", "authorization"],
    ["Will you now or in the future require sponsorship for employment visa status (e.g., H-1B, etc.)?", "sponsorship"],
    ["Legally authorized to work in the United States", "authorization"],
    ["Legally authorized to work in the country of the job", "authorization"],
    ["Requires visa sponsorship for US roles", "sponsorship"],
    ["Requires visa sponsorship", "sponsorship"],
    ["Immigration sponsorship", "sponsorship"],
    ["Will you now or in the future require Northwind to sponsor an immigration case in order to employ you?", "sponsorship"],
    ["Do you have the right to work in the UK?", "authorization"],
    ["Are you eligible to work in Canada?", "authorization"],
    ["Are you permitted to work in Ireland?", "authorization"],
    ["Do you hold a valid work permit?", "authorization"],
    ["Do you have a visa to work in the US?", null], // not one of the known shapes: a visa may or may not allow work
    ["Do you have the required work permit?", "authorization"],
    ["Do you need a visa to work in the US?", "sponsorship"],
    ["Is a visa required?", "sponsorship"],
    ["Do you need a work permit for Switzerland?", "sponsorship"],
    ["Do you require sponsorship for work authorization?", "sponsorship"],
    ["Will you require sponsorship to work in the US?", "sponsorship"],
    ["Are you eligible for visa sponsorship?", null],
    ["Are you authorized to work in the US without sponsorship?", "both"],
    ["Are you able to work in the UK without sponsorship?", "both"],
    ["Are you legally authorized to work, or will you require sponsorship?", null],
    ["Do you have a work permit or need sponsorship?", null],
    ["Are you authorized to work in the US without sponsorship, or will you require sponsorship later?", null],
    ["Is your work authorization dependent on sponsorship?", null],
    ["I am authorized to work in the US and do not require sponsorship", null],
    ["Are you authorized to work in the US without sponsorship, now or in the future?", "both"],
    ["Can you work in the US without needing a visa?", "both"],
    ["I will not require sponsorship", "sponsorship"],
    ["Are you authorized to work in the US without a visa?", "both"],
    ["Will you now or in the future require Acme to commence (\"sponsor\") an immigration case in order to employ you (for example, H-1B)?", "sponsorship"],
    ["Will you now or in the future require visa sponsorship to legally work in the United States?", "sponsorship"],
    ["Will you require sponsorship to be legally authorized to work in the US?", "sponsorship"],
    ["Will you require visa sponsorship in order to be eligible to work in the UK?", "sponsorship"],
    ["Will you require sponsorship in order to have the right to work in the UK?", "sponsorship"],
    ["Will you now or in the future require sponsorship? Note: we do not sponsor visas for this role.", "sponsorship"],
    ["Do you require a visa or work permit to work in the UK?", "sponsorship"],
    ["Do you need a visa, work permit or residence permit?", "sponsorship"],
    ["Are you legally authorized to work in the US? (We do not offer sponsorship)", "authorization"],
    ["Are you legally authorized to work in the U.S.? We do not sponsor visas.", "authorization"],
    ["We do not sponsor visas. Are you authorized to work in the US?", "authorization"],
    ["Authorized to work in the US. We do not sponsor visas", "authorization"],
    ["Authorized to work in the US (without sponsorship)", null],
    ["Are you authorized to work in the US? Will you require sponsorship?", null],
    ["Are you authorized to work in the US? If so, will you need a visa later?", null],
    ["We do not sponsor visas. Is this a problem for you?", null],
    ["Benötigen Sie Sponsoring, um in Deutschland arbeiten zu dürfen?", "sponsorship"],
    ["Avez-vous besoin de sponsoring pour avoir le droit de travailler en France ?", "sponsorship"],
    ["¿Necesita patrocinio para estar autorizado a trabajar en España?", "sponsorship"],
    // Neither can be told
    ["What is your current immigration status?", null],
    ["Visa status", null],
    ["Willing to relocate", null],
    // The other six languages
    ["Êtes-vous autorisé à travailler en France ?", "authorization"],
    ["Avez-vous un permis de travail ?", "authorization"],
    ["Avez-vous besoin d'un visa pour travailler en Suisse ?", "sponsorship"],
    ["Avez-vous besoin de sponsoring ?", "sponsorship"],
    ["Pouvez-vous travailler en France sans parrainage ?", "both"],
    ["Haben Sie eine Arbeitserlaubnis?", "authorization"],
    ["Sind Sie berechtigt, in Deutschland zu arbeiten?", "authorization"],
    ["Besitzen Sie die erforderliche Arbeitserlaubnis?", "authorization"],
    ["Benötigen Sie ein Arbeitsvisum?", "sponsorship"],
    ["Benötigen Sie eine Arbeitserlaubnis für die Schweiz?", "sponsorship"],
    ["Wird Sponsoring benötigt?", "sponsorship"],
    ["Dürfen Sie ohne Sponsoring in Deutschland arbeiten?", "both"],
    ["¿Está autorizado para trabajar en España?", "authorization"],
    ["¿Cuenta con permiso de trabajo en España?", "authorization"],
    ["¿Necesita patrocinio de visado ahora o en el futuro?", "sponsorship"],
    ["¿Necesita visado o tarjeta de residencia?", "sponsorship"],
    ["¿Está autorizado para trabajar sin patrocinio?", "both"],
    ["È autorizzato a lavorare in Italia?", "authorization"],
    ["Possiede un permesso di lavoro valido?", "authorization"],
    ["Possiede un permesso di soggiorno valido?", null],
    ["Ha bisogno di visto?", "sponsorship"],
    ["È autorizzato a lavorare senza sponsorizzazione?", "both"],
    ["Bent u gerechtigd om in Nederland te werken?", "authorization"],
    ["Heeft u een werkvergunning?", "authorization"],
    ["Heeft u een visum nodig om in Nederland te werken?", "sponsorship"],
    ["Heeft u sponsoring nodig?", "sponsorship"],
    ["Mag u zonder sponsoring in Nederland werken?", "both"],
    ["Tem autorização para trabalhar em Portugal?", "authorization"],
    ["Tem direito a trabalhar na União Europeia?", "authorization"],
    ["Necessita de visto de trabalho?", "sponsorship"],
    ["Precisa de patrocínio?", "sponsorship"],
    ["Está autorizado a trabalhar sem patrocínio?", "both"],
  ];
  it.each(KINDS)("%s → %s", (q, kind) => {
    expect(eligibilityKind(q)).toBe(kind);
  });

  const SAME_PLACE = [
    stored("auth", "Authorized to work in the US", "Yes"),
    stored("spon", "Requires visa sponsorship for US roles", "No"),
    stored("both", "Authorized to work in the US without sponsorship", "Yes"),
    stored("status", "Immigration status in the US", "Citizen"),
  ];
  it.each([
    ["Are you legally authorized to work in the US?", "auth", "Yes"],
    ["Will you require sponsorship to work in the US?", "spon", "No"],
    ["Are you able to work in the US without sponsorship?", "both", "Yes"],
    ["What is your immigration status in the US?", null, "Yes"],
    ["Immigration status in the US?", "status", "Citizen"],
  ])("%s takes only the answer of its own kind", (q, own, value) => {
    for (const s of SAME_PLACE) {
      for (const v of ["Yes", "No", "Citizen"]) {
        const kept = reply(field(q, { kind: "text", options: undefined }), { value: v, answerId: s.id }, SAME_PLACE).length > 0;
        const allowed = s.id === own && (v === value || v === "Citizen" || s.id === "status");
        expect([s.id, v, kept]).toEqual([s.id, v, allowed]);
      }
    }
  });
});

describe("a sponsorship question that states its purpose or carries a note", () => {
  const PAIR = [
    stored("spon", "Requires visa sponsorship for US roles", "No"),
    stored("both", "Authorized to work in the US without sponsorship", "Yes"),
    stored("auth", "Authorized to work in the US", "Yes"),
  ];
  const run = (q: string, value: string, answerId: string) => reply(field(q), { value, answerId }, PAIR, "US");
  it.each([
    "Will you now or in the future require visa sponsorship to legally work in the United States?",
    "Will you require sponsorship to be legally authorized to work in the US?",
    "Will you now or in the future require sponsorship? Note: we do not sponsor visas for this role.",
  ])("%s", (q) => {
    expect(run(q, "No", "spon")).toMatchObject([{ use: "check" }]);
    expect(run(q, "Yes", "spon")).toEqual([]);
    for (const v of ["Yes", "No"]) expect([run(q, v, "both"), run(q, v, "auth")]).toEqual([[], []]);
  });
  it("leaves an authorization question open to its own answer", () => {
    expect(run("Are you legally authorized to work in the US? (We do not offer sponsorship)", "Yes", "auth")).toMatchObject([{ use: "check" }]);
    expect(run("Are you legally authorized to work in the US? (We do not offer sponsorship)", "Yes", "both")).toEqual([]);
  });
});

describe("known shapes", () => {
  const SPON = stored("spon", "Requires visa sponsorship for US roles", "No");
  const AUTH = stored("auth", "Authorized to work in the US", "Yes");
  const run = (q: string, value: string, s: PromptAnswer) => reply(field(q), { value, answerId: s.id }, [SPON, AUTH], "US");
  it.each([
    "Do you now, or will you in the future, require sponsorship from our bank to obtain or retain authorization to work in the US?",
    "Do you now or will you in the future require sponsorship to obtain, extend or renew your work authorization?",
    "Will you require employer sponsorship to obtain or maintain work authorization in the United States?",
    "Do you require sponsorship or assistance to be able to work in the US?",
    "Do you require any form of sponsorship or a permit to work in the US?",
    "Will you require sponsorship for a non-immigrant visa?",
    "Will you require sponsorship (for example, H-1B, TN, L-1, or transfer of a non-immigrant visa)?",
    "Will you need sponsorship to continue your employment authorization beyond its current expiration date?",
    "Will you require sponsorship now or in the future, including if your OPT expires?",
    "Will you, now or in the future, require sponsorship (e.g., H-1B visa) to work in the United States?",
    "Do you now, or will you in the future, require sponsorship for an employment visa?",
    "Will you now or in the future require H-1B sponsorship from Northwind Labs?",
    "Will you require visa sponsorship now or in the future to continue working for our company?",
    "Please indicate whether you require visa sponsorship to work in the US",
    "Visa sponsorship: will you require sponsorship to work in the US?",
    "Will you now or in the future require us to sponsor you?",
  ])("sponsorship: %s", (q) => {
    expect(eligibilityKind(q)).toBe("sponsorship");
    expect(run(q, "No", SPON)).toMatchObject([{ use: "check" }]);
    expect(run(q, "Yes", SPON)).toEqual([]);
    for (const v of ["Yes", "No"]) expect(run(q, v, AUTH)).toEqual([]);
  });

  it.each([
    "Are you legally authorized to work in the U.S. (i.e., US citizen, permanent resident, non-immigrant visa)?",
    "Are you authorized to work in the US without limitation?",
    "Are you legally authorized to work in the United States on a full-time basis for any employer?",
    "Are you currently legally entitled to work full time in the US for Northwind Labs, Inc?",
    "Do you have unrestricted work authorization in the US?",
    "Have you got the legal right to work in the US?",
    "Can you legally work in the US in this position?",
    "ARE YOU LEGALLY AUTHORIZED TO WORK IN THE UNITED STATES?",
    "Are You Legally Authorized to Work in the United States?",
    "US work authorization",
    "Right to work in the US",
    "Work authorization: are you legally authorized to work in the US?",
    "Please confirm that you are authorized to work in the US",
    "Are you authorized to work in the country where this role is based?",
    "Are you legally authorized to work in the country for which you are applying?",
    "Are you authorized to work in New York City?",
  ])("authorization: %s", (q) => {
    expect(eligibilityKind(q)).toBe("authorization");
    expect(run(q, "Yes", AUTH)).toMatchObject([{ use: "check" }]);
    expect(run(q, "No", AUTH)).toEqual([]);
    for (const v of ["Yes", "No"]) expect(run(q, v, SPON)).toEqual([]);
  });

  it.each([
    "Is there anything that would prevent you from being legally authorized to work in the US?",
    "Is your right to work in the US subject to a time limit?",
    "Will your US work authorization end within the next 12 months?",
    "Have you ever had a US visa or work permit cancelled?",
    "Have you ever been rejected for a US work permit?",
    "Have you applied for a US work permit?",
    "Are you awaiting work authorization in the US?",
    "Are you currently on a visa in the US?",
    "Are you authorized to work in the US only with a visa?",
    "Are you authorized to work in the US beyond your current visa?",
    "Were you ever authorized to work in the US?",
    "Will you stop being authorized to work in the US?",
    "Do you dispute that you are authorized to work in the US?",
    "Will you refuse to require sponsorship?",
    "Do you have the right to work in the US temporarily?",
    "Are You Authorized to Work in Limited Capacity?",
    "Do You Require Sponsorship for Less Than One Year?",
    "Are you authorized to work in Temporary Status?",
    "Do you require sponsorship to work or have the right to work in the US?",
    "Avez-vous le droit de travailler ou besoin de sponsoring ?",
    "Ha il diritto di lavorare in Italia o bisogno di visto?",
    "Werden Sie Ihre Arbeitserlaubnis verlieren?",
    "Haben Sie eine befristete Arbeitserlaubnis?",
    "Avez-vous demandé un permis de travail ?",
    "¿Está pendiente su permiso de trabajo?",
    "Ha perso il permesso di lavoro?",
    "Verloopt uw werkvergunning?",
    "A sua autorização de trabalho vai caducar?",
    "Avez-vous besoin de sponsoring ou êtes-vous autorisé à travailler ?",
  ])("neither: %s", (q) => {
    expect(eligibilityKind(q)).toBeNull();
    for (const v of ["Yes", "No"]) for (const s of [AUTH, SPON]) expect(run(q, v, s)).toEqual([]);
  });

  it("an unknown shape takes only the very same question, as it was answered", () => {
    for (const q of ["Have you applied for a US work permit?", "Are you awaiting work authorization in the US?", "Is it not true that you need a US visa?"]) {
      const same = [stored("same", q, "Yes")];
      expect(reply(field(q), { value: "Yes", answerId: "same" }, same)).toMatchObject([{ use: "check" }]);
      expect(reply(field(q), { value: "No", answerId: "same" }, same)).toEqual([]);
    }
  });

  it("a place chosen in answer to where they may work claims that they may", () => {
    const options = ["United States", "Germany"].map((label) => ({ value: label, label }));
    const can = (q: string, own: string) => reply(field(q, { kind: "checkboxGroup", options }), { values: ["United States"], answerId: "a" }, [stored("a", "Authorized to work in the US", own)], "US").length > 0;
    expect([can("In which countries are you authorized to work?", "Yes"), can("In which countries are you authorized to work?", "No")]).toEqual([true, false]);
    expect([can("In which countries are you not authorized to work?", "Yes"), can("In which countries are you not authorized to work?", "No")]).toEqual([false, true]);
  });

  it("reads hostile labels quickly", () => {
    for (const u of ["to ", "to be able to work ", "in the country in the ", "work permit ", "require sponsorship to ", "or ", "now or ", "the plc ", "for Acme ", "in Paris ", "a visa or ", "not "]) {
      for (const start of ["Are you authorized to work ", "Do you require sponsorship ", "Do you need a visa ", "Avez-vous besoin de ", ""]) {
        const q = `${start}${u.repeat(2000 / u.length)}x?`;
        const t0 = performance.now();
        eligibilityKind(q);
        negation(q);
        expect([u, start, performance.now() - t0 < 250]).toEqual([u, start, true]);
      }
    }
  });
});

describe("a need for the right to work, in another language", () => {
  const YES = ["Oui", "Ja", "Sí", "Sì", "Sim"];
  const ROW = [stored("a", "Legally authorized to work", "Yes")];
  it.each([
    // The review's sentences
    "¿Necesita autorización para trabajar en España?",
    "¿Necesita obtener autorización para trabajar?",
    "Benötigen Sie eine Arbeitsberechtigung?",
    "Brauchen Sie eine Arbeitsberechtigung für Deutschland?",
    "Avez-vous besoin d'être autorisé à travailler en France ?",
    "Ha bisogno di essere autorizzato a lavorare in Italia?",
    "Precisa estar autorizado a trabalhar em Portugal?",
    "Necessita del diritto di lavorare in Italia?",
    // Every document or right word of each language
    "Avez-vous besoin d'un permis de travail ?",
    "Avez-vous besoin d'une autorisation de travail ?",
    "Avez-vous besoin du droit de travailler en France ?",
    "Nécessitez-vous un permis de travail ?",
    "Benötigen Sie eine Arbeitserlaubnis?",
    "Benötigen Sie eine Arbeitsgenehmigung?",
    "Ist eine Arbeitsberechtigung erforderlich?",
    "Brauchen Sie das Recht, in Deutschland zu arbeiten?",
    "¿Necesita permiso de trabajo?",
    "¿Necesita autorización de trabajo?",
    "¿Requiere derecho a trabajar en España?",
    "¿Necesita estar autorizado para trabajar en España?",
    "Ha bisogno di un permesso di lavoro?",
    "Richiede il diritto di lavorare in Italia?",
    "Heeft u een werkvergunning nodig?",
    "Heeft u een tewerkstellingsvergunning nodig?",
    "Heeft u toestemming om in Nederland te werken nodig?",
    "Heeft u het recht nodig om te werken in Nederland?",
    "Precisa de autorização de trabalho?",
    "Precisa de autorização para trabalhar em Portugal?",
    "Necessita de direito a trabalhar em Portugal?",
    "Precisa de licença de trabalho?",
  ])("%s", (q) => {
    expect(["sponsorship", null]).toContain(eligibilityKind(q));
    for (const v of [...YES, "Yes", "Nein", "No"]) expect(reply(field(q, { options: undefined, kind: "combobox" }), { value: v, answerId: "a" }, ROW)).toEqual([]);
  });

  it("is not what holding the required permit asks", () => {
    for (const q of ["Besitzen Sie die erforderliche Arbeitserlaubnis?", "Avez-vous un permis de travail ?", "¿Tiene autorización para trabajar en España?", "Tem autorização de trabalho?"]) expect(eligibilityKind(q)).toBe("authorization");
  });
});

describe("eligible for employment", () => {
  it.each(["Are you legally eligible for employment in the United States?", "Are you eligible for employment in the US?", "Are you authorized for employment in the US?"])("%s", (q) => {
    expect(questionClass(q)).toBe("eligibility");
    expect(eligibilityKind(q)).toBe("authorization");
    expect(reply(field(q), { value: "No", answerId: "us" })).toMatchObject([{ use: "check" }]);
    expect(reply(field(q), { value: "Yes", origin: "inferred" })).toEqual([]);
  });
});

describe("a parenthetical in an authorization question", () => {
  const AUTH = [stored("a", "Authorized to work in the US", "Yes")];
  const run = (q: string) => reply(field(q), { value: "Yes", answerId: "a" }, AUTH, "US");
  it.each(["(temporarily)", "(only on OPT)", "(subject to visa renewal)", "(on a visa)", "(OPT)", "(with restrictions)", "(part of the year)"])("that may limit it leaves the kind open: %s", (paren) => {
    const q = `Are you authorized to work in the US ${paren}?`;
    expect(eligibilityKind(q)).toBeNull();
    expect(run(q)).toEqual([]);
    expect(eligibilityKind(`Authorized to work in the US ${paren}`)).toBeNull();
  });
  it.each(["(e.g., H-1B, green card)", "(for example, US citizen or permanent resident)", "(i.e., US citizen, permanent resident, non-immigrant visa)", "(Required)", "(Yes/No)", "(yes or no)", "(United States)", "(USA)"])("that is known to be harmless changes nothing: %s", (paren) => {
    const q = `Are you authorized to work in the US ${paren}?`;
    expect(eligibilityKind(q)).toBe("authorization");
    expect(run(q)).toHaveLength(1);
  });
  it("keeps an option from claiming more than the answer", () => {
    const options = ["Yes, I am authorized to work in the US (temporarily)", "Yes"].map((label) => ({ value: label, label }));
    const kept = options.map((o) => reply(field(US_Q, { options }), { value: o.label, answerId: "a" }, AUTH).length > 0);
    expect(kept).toEqual([false, true]);
  });
});

describe("a plural ending in brackets", () => {
  const ROWS = [stored("us", "Authorized to work in the US", "Yes"), stored("bare", "Legally authorized to work", "Yes")];
  it.each([
    "Are you legally authorized to work in the country(ies) where this role is based?",
    "Are you legally authorized to work in the country(s) for which you are applying?",
    "Are you authorized to work in the location(s) you are applying for?",
  ])("is no parenthetical: %s", (q) => {
    expect(eligibilityKind(q)).toBe("authorization");
    for (const s of ROWS) {
      expect(reply(field(q), { value: "Yes", answerId: s.id }, ROWS, "US")).toHaveLength(1);
      expect(reply(field(q), { value: "No", answerId: s.id }, ROWS, "US")).toEqual([]);
    }
  });
  it("is told from a word in brackets", () => {
    expect(eligibilityKind("Are you authorized to work in the US (s)?")).toBeNull();
    expect(negation("I do not have the work permit(s)")).toBe(-1);
  });
});

describe("a sponsorship question whose purpose ends in the place of the role", () => {
  const spon = (value: string) => [stored("us", "Requires visa sponsorship for US roles", value), stored("bare", "Requires visa sponsorship", value)];
  const AUTH = stored("auth", "Authorized to work in the US", "Yes");
  const run = (q: string, value: string, answers: PromptAnswer[], id: string) => reply(field(q), { value, answerId: id }, answers, "US").length > 0;
  const opposite = (v: string) => (v === "Yes" ? "No" : "Yes");

  it.each([
    "Will you require sponsorship to work in the country where this role is based?",
    "Will you now or in the future require visa sponsorship to work in the country where this job is located?",
    "Will you require sponsorship to work in the country for which you are applying?",
    "Do you require visa sponsorship to work in this country?",
    "Do you require visa sponsorship to work in this location?",
    // The same question, worded a little differently
    "Will you require sponsorship to work in the country(ies) where this role is based?",
    "Will you require sponsorship to work in the location of this role?",
    "Will you require sponsorship to work in the country in which the position is located?",
    "Will you require sponsorship to work in the country where the role you are applying for is based?",
    "Will you require sponsorship to work in the country you are applying to?",
    "Will you require sponsorship to work in the country where you are applying?",
    "Will you require sponsorship to obtain or maintain your work authorization in the country where this role is based?",
    "Will you require sponsorship to work in this role in the country where the job is located?",
    "Do you require visa sponsorship to work within the United States?",
    "Do you require visa sponsorship to work in the US for this opportunity?",
  ])("takes its own answer only: %s", (q) => {
    expect(eligibilityKind(q)).toBe("sponsorship");
    expect(negation(q)).toBe(1);
    for (const own of ["Yes", "No"]) {
      for (const id of ["us", "bare"]) {
        expect([id, own, run(q, own, spon(own), id), run(q, opposite(own), spon(own), id)]).toEqual([id, own, true, false]);
      }
    }
    for (const v of ["Yes", "No"]) expect(run(q, v, [AUTH], "auth")).toBe(false);
  });

  it.each([
    "Will you not require sponsorship to work in the country where this role is based?",
    "I will not now or in the future require visa sponsorship to work in the country where this job is located",
    "You will not require sponsorship to work in the country for which you are applying",
    "I do not require visa sponsorship to work in this country",
    "Do you not require visa sponsorship to work in this location?",
  ])("is read the other way round when negated: %s", (q) => {
    expect(negation(q)).toBe(-1);
    for (const own of ["Yes", "No"]) {
      for (const id of ["us", "bare"]) {
        expect([id, own, run(q, own, spon(own), id), run(q, opposite(own), spon(own), id)]).toEqual([id, own, false, true]);
      }
    }
  });

  it.each([
    "Will you require sponsorship to work in the country where this role is not based?",
    "Will you require sponsorship not to work in this country?",
    "Will you not require sponsorship to work in the country where this role is not based?",
    "Will you require no sponsorship to work in this location?",
  ])("is left blank when the negation is elsewhere: %s", (q) => {
    for (const own of ["Yes", "No"]) for (const v of ["Yes", "No"]) for (const id of ["us", "bare"]) expect(run(q, v, spon(own), id)).toBe(false);
  });

  const FIVE = [
    "Will you require sponsorship to work in the country where this role is based",
    "Will you now or in the future require visa sponsorship to work in the country where this job is located",
    "Will you require sponsorship to work in the country for which you are applying",
    "Do you require visa sponsorship to work in this country",
    "Do you require visa sponsorship to work in this location",
  ];
  const LIMITED = ["only on OPT", "(only on OPT)", "temporarily", "after your OPT ends only", "for less than one year", "or are you authorized to work", "or have the right to work", "and are you a citizen"];
  it.each(FIVE.flatMap((q) => LIMITED.map((limit) => `${q} ${limit}?`)))("has no kind beside a limit or a second question: %s", (q) => {
    expect(eligibilityKind(q)).toBeNull();
    for (const own of ["Yes", "No"]) for (const v of ["Yes", "No"]) for (const id of ["us", "bare"]) expect(run(q, v, spon(own), id)).toBe(false);
  });

  // A country that need not be the role's: the job's own answer may be wrong there.
  it.each([
    "Will you require sponsorship to work in your country?",
    "Will you require sponsorship to work in that country?",
    "Will you require sponsorship to work in the country where you are based?",
    "Will you require sponsorship to work in the country where you are located?",
    "Will you require sponsorship to work in the country in which you are employed?",
    "Will you require sponsorship to work in the country of your employment?",
    "Will you require sponsorship to work in the countries for which you are applying?",
    "Will you require sponsorship to work in another country?",
    "Will you require sponsorship to work in any location?",
    "Will you require sponsorship to work in the country you are applying from?",
    "Will you require sponsorship to work in the country where you have applied?",
    "Will you require sponsorship to work in the country in which you applied?",
    "Will you require sponsorship to work in the country where you will have to be for this job?",
    "Do you require sponsorship to keep your current job in this country?",
    "Do you require sponsorship to continue your employment in this country?",
    "Do you require sponsorship to work for your current employer in this country?",
  ])("has no kind when the country may be another: %s", (q) => {
    expect(eligibilityKind(q)).toBeNull();
    for (const own of ["Yes", "No"]) for (const v of ["Yes", "No"]) for (const id of ["us", "bare"]) expect(run(q, v, spon(own), id)).toBe(false);
  });

  it("still follows the place of the question and of the stored answer", () => {
    const q = `${FIVE[0]}?`;
    const at = (job: string | null, id: string) => reply(field(q), { value: "No", answerId: id }, spon("No"), job).map((a) => a.use);
    expect([at("US", "us"), at("CA", "us"), at(null, "us")]).toEqual([["check"], [], []]);
    expect([at("US", "bare"), at("CA", "bare"), at(null, "bare")]).toEqual([["check"], ["check"], ["check"]]);
  });

  it("is read quickly when hostile", () => {
    for (const u of ["in this country ", "in the country where this role is based ", "in this role ", "to work in this country ", "in Paris ", "US ", "within the US or UK ", "your "]) {
      for (const start of ["Do you require sponsorship to work ", "Do you need a visa to ", "Sponsorship to work "]) {
        const q = `${start}${u.repeat(2000 / u.length)}x?`;
        const t0 = performance.now();
        eligibilityKind(q);
        negation(q);
        // MAX_WORDS bounds the reading; a text just under it is the worst case.
        const near = `${start}${u.repeat(Math.floor(50 / u.trim().split(" ").length))}x?`;
        eligibilityKind(near);
        expect([u, start, performance.now() - t0 < 250]).toEqual([u, start, true]);
      }
    }
  });
});

describe("a question about a country or job of the candidate's own", () => {
  const rows = (value: string) => [
    stored("authUs", "Authorized to work in the US", value),
    stored("authBare", "Legally authorized to work", value),
    stored("sponUs", "Requires visa sponsorship for US roles", value),
    stored("sponBare", "Requires visa sponsorship", value),
  ];
  const kept = (q: string, value: string, own: string) => rows(own).filter((s) => reply(field(q), { value, answerId: s.id }, rows(own), "US").length > 0).map((s) => s.id);
  const nothing = (q: string) => {
    expect(eligibilityKind(q)).toBeNull();
    for (const own of ["Yes", "No"]) for (const v of ["Yes", "No"]) expect([own, v, kept(q, v, own)]).toEqual([own, v, []]);
  };

  it.each([
    "Do you require sponsorship in the country where you are located?",
    "Are you authorized to work in the country where you are located?",
    "Are you authorized to work in your country?",
    "Do you require sponsorship to keep your current job in the US?",
    "Do you not require sponsorship in the country where you are located?",
    "I do not require sponsorship in the country where you are located",
    "Are you not authorized to work in the country where you are located?",
    "I am not authorized to work in the country where I am located",
    "Are you not authorized to work in your country?",
    "I am not authorized to work in your country",
    "Do you not require sponsorship to keep your current job in the US?",
    "I do not require sponsorship to keep your current job in the US",
  ])("probed, and negated: %s", nothing);

  const OWN = [
    "in your country", "in your current country", "in that country", "within that country", "in your location", "in your state", "in that location",
    ...["where", "in which"].flatMap((w) => ["are located", "are based", "are currently located", "'re based", "live", "currently live", "reside", "are", "have a job"].map((v) => `in the country ${w} you${v.startsWith("'") ? v : ` ${v}`}`)),
    "in the location where you are based", "in the country that you are in", "in the country you are in", "in this country where you are based", "in the country of your residence", "in the country of your job", "in your country of residence", "in the country where your job is located",
    "in the country where you have applied", "in the country", "in the countries for which you are applying", "in the locations where you are based", "where you live", "in Your Country", "in the Current Country", "in Home Country",
  ];
  it.each(
    OWN.flatMap((place) => [
      `Are you authorized to work ${place}?`,
      `Are you not legally authorized to work ${place}?`,
      `Do you have the right to work ${place}?`,
      `Can you legally work ${place}?`,
      `Do you require sponsorship ${place}?`,
      `Will you not require sponsorship ${place}?`,
      `Will you require sponsorship to work ${place}?`,
    ]),
  )("has no kind: %s", nothing);

  it.each([
    "Do you require sponsorship to keep your job?",
    "Do you require sponsorship to keep your current role?",
    "Do you require sponsorship to retain your position in the US?",
    "Do you require sponsorship to work for your current employer?",
    "Do you require sponsorship to continue your employment?",
    "Do you require sponsorship to remain in your current position in the US?",
    "Do you require sponsorship for your current role?",
    "Do you require sponsorship for your employment?",
    "Do you require sponsorship from your current employer?",
    "Do you require sponsorship from your employer to work in the US?",
    "Will you not require sponsorship to keep your current role?",
    "Do you require sponsorship to continue your work in the US?",
    "Do you require sponsorship to maintain your legal employment in the US?",
    "Do you require sponsorship for your current opportunity?",
    "Are you authorized to work for your current employer?",
    "Are you not authorized to work in the US for your current employer?",
  ])("has no kind, about the job they have: %s", nothing);

  it.each([
    "Êtes-vous autorisé à travailler dans votre pays ?",
    "Avez-vous besoin d'un visa pour travailler dans votre pays ?",
    "Êtes-vous autorisé à travailler dans le pays où vous êtes ?",
    "Avez-vous besoin de sponsoring pour votre emploi ?",
    "Sind Sie berechtigt, in dem Land zu arbeiten, in dem Sie sind?",
    "Ich bin berechtigt, in dem Land zu arbeiten, in dem ich bin",
  ])("has no kind, in another language: %s", nothing);

  it.each([
    "in the country where this role is based", "in the country in which you are applying", "in this country", "in the US", "in this location", "in the country for which you are applying",
    "in the country of the job", "in the country of this role", "in the country in which this position is located", "within the country where the job is located", "in the country where this position will be based",
    "in the country you are applying for", "in the country where the role you're applying for is located", "in the country(ies) where this role is based", "here",
  ])("but the role's own country still fills: %s", (place) => {
    for (const own of ["Yes", "No"]) {
      const not = own === "Yes" ? "No" : "Yes";
      const auth = `Are you authorized to work ${place}?`;
      expect([kept(auth, own, own), kept(auth, not, own)]).toEqual([["authUs", "authBare"], []]);
      if (place === "here") continue;
      const spon = [`Do you require sponsorship ${place}?`, `Will you require sponsorship to work ${place}?`];
      for (const q of spon) expect([q, kept(q, own, own), kept(q, not, own)]).toEqual([q, ["sponUs", "sponBare"], []]);
    }
  });

  it.each([
    "Will you require sponsorship to continue your employment authorization beyond its current expiration date?",
    "Will you require sponsorship for your employment visa status?",
    "Will you require sponsorship to extend your work permit or your work authorization?",
    "Will you require sponsorship from our company to work in the US?",
    "Will you now or in the future require visa sponsorship to continue working for our company?",
  ])("and neither a permit nor the employer asking is a job they have: %s", (q) => {
    expect([kept(q, "No", "No"), kept(q, "Yes", "No")]).toEqual([["sponUs", "sponBare"], []]);
  });
});

describe("a long list is read quickly", () => {
  const COUNTRIES = "Germany France Spain Italy Poland Portugal Austria Belgium Ireland Sweden Norway Denmark Finland Greece Hungary Romania Bulgaria Croatia Slovenia Estonia Latvia Lithuania".split(" ");
  const many = (n: number, join: string) => Array.from({ length: n }, (_, i) => COUNTRIES[i % COUNTRIES.length]).join(join);
  const HEADS = ["Are you authorized to work in", "Do you require sponsorship in", "Will you require sponsorship to work in", "Will you require sponsorship to work within"];
  const quick = (q: string) => {
    const t0 = performance.now();
    eligibilityKind(q);
    negation(q);
    expect(performance.now() - t0).toBeLessThan(250);
  };

  it.each(HEADS.flatMap((h) => [22, 40, 58].flatMap((n) => [", ", " and ", " or ", " in the ", ", and in the "].map((join) => [h, n, join] as const))))("%s %i countries, joined by '%s'", (h, n, join) => {
    for (const tail of [" zebra lamp", "", " require sponsorship", " only"]) quick(`${h} ${many(n, join)}${tail}?`);
    quick(`${h} ${many(Math.floor(n / 2), join)} zebra lamp ${many(Math.ceil(n / 2), join)}?`);
  });

  // Every other repetition of accepted words, as long as a label that is read may be.
  it.each([
    "now", "currently", "now or", "in the future", "at this time",
    "visa sponsorship", "a visa", "visa", "work permit", "visa permit sponsorship", "employment visa or sponsorship",
    "i i do", "i do", "do you i will", "you will",
    "in this role", "for Acme", "from our company", "in this country", "in the country you apply to", "US", "in plc", "full time",
    "to work in the US", "for a visa", "without a visa", "valid legal", "right to work",
    "not now", "now yet", "currently now",
  ])("other words, repeated: %s", (unit) => {
    const heads = ["Are you authorized to work", "Do you require sponsorship", "Do you need", "Will you require sponsorship to work", "Do you have", "Do you not", "Do you"];
    for (const h of heads) for (const end of ["", " zebra lamp", " require sponsorship", " authorized to work"]) {
      const room = 59 - h.split(" ").length - end.trim().split(" ").length;
      quick(`${h} ${Array(Math.floor(room / unit.split(" ").length)).fill(unit).join(" ")}${end}?`);
    }
  });

  it.each([1, 2, 3, 4, 5, 6])("%i countries keep their kind", (n) => {
    for (const join of [", ", " and ", " or ", ", and "]) {
      expect(eligibilityKind(`Are you authorized to work in ${many(n, join)}?`)).toBe("authorization");
      for (const h of HEADS.slice(1)) expect([h, join, eligibilityKind(`${h} ${many(n, join)}?`)]).toEqual([h, join, "sponsorship"]);
    }
  });
});

describe("the country in another language", () => {
  const ROWS = [
    stored("authUs", "Authorized to work in the US", "Yes"),
    stored("authBare", "Legally authorized to work", "Yes"),
    stored("sponUs", "Requires visa sponsorship for US roles", "No"),
    stored("sponBare", "Requires visa sponsorship", "No"),
  ];
  const filled = (q: string) => ROWS.flatMap((s) => ["Yes", "No"].filter((v) => reply(field(q), { value: v, answerId: s.id }, ROWS, "US").length).map((v) => `${s.id} ${v}`));
  const ASK: Record<string, [auth: (c: string) => string, spon: (c: string) => string]> = {
    fr: [(c) => `Êtes-vous autorisé à travailler ${c} ?`, (c) => `Avez-vous besoin d'un visa pour travailler ${c} ?`],
    de: [(c) => `Sind Sie berechtigt, ${c} zu arbeiten?`, (c) => `Benötigen Sie ein Visum, um ${c} zu arbeiten?`],
    es: [(c) => `¿Está autorizado a trabajar ${c}?`, (c) => `¿Necesita visado para trabajar ${c}?`],
    it: [(c) => `È autorizzato a lavorare ${c}?`, (c) => `Ha bisogno di visto per il lavoro ${c}?`],
    nl: [(c) => `Bent u gerechtigd om ${c} te werken?`, (c) => `Heeft u een visum nodig om ${c} te werken?`],
    pt: [(c) => `Está autorizado a trabalhar ${c}?`, (c) => `Precisa de visto para o trabalho ${c}?`],
  };
  const both = (lang: string, place: string) => ASK[lang].map((f) => f(place));

  it.each([
    ["fr", "dans le pays"], ["fr", "dans les pays"], ["fr", "au pays"], ["fr", "dans un pays"], ["fr", "dans le pays de travail"], ["fr", "dans le pays de l'entreprise"], ["fr", "dans le pays de l'employeur"], ["fr", "dans le pays de votre poste"],
    ["de", "in dem Land"], ["de", "in einem Land"], ["de", "in dem Land, in dem Sie sind,"], ["de", "in dem Land der Arbeitserlaubnis"],
    ["es", "en el país"], ["es", "en un país"], ["es", "en el país de la empresa"], ["es", "en el país de trabajo"],
    ["it", "nel paese"], ["it", "in un paese"], ["it", "nel paese di lavoro"],
    ["nl", "in het land"], ["nl", "in een land"],
    ["pt", "no país"], ["pt", "em um país"], ["pt", "no país da empresa"], ["pt", "no país de trabalho"],
  ])("that may not be the role's has no kind (%s): %s", (lang, place) => {
    for (const q of both(lang, place)) expect([q, eligibilityKind(q), filled(q)]).toEqual([q, null, []]);
  });

  it.each([
    ["fr", "dans ce pays"], ["fr", "dans le pays du poste"], ["fr", "dans le pays de ce poste"], ["fr", "dans le pays de l'emploi"],
    ["de", "in diesem Land"], ["de", "in dem Land der Stelle"],
    ["es", "en este país"], ["es", "en el país del puesto"], ["es", "en el país de este puesto"], ["es", "en el país del empleo"],
    ["it", "in questo paese"],
    ["nl", "in dit land"],
    ["pt", "em este país"], ["pt", "no país do cargo"], ["pt", "no país de este cargo"], ["pt", "no país do emprego"],
  ])("keeps its kind when it is the role's (%s): %s", (lang, place) => {
    const [auth, spon] = both(lang, place);
    expect([eligibilityKind(auth), filled(auth)]).toEqual(["authorization", ["authUs Yes", "authBare Yes"]]);
    expect([eligibilityKind(spon), filled(spon)]).toEqual(["sponsorship", ["sponUs No", "sponBare No"]]);
  });
});

describe("an eligibility text without a kind is unclear, never silent", () => {
  const rows = (own: string, place = "the US") => [
    stored("auth", `Authorized to work in ${place}`, own),
    stored("authBare", "Legally authorized to work", own),
    stored("spon", `Requires visa sponsorship to work in ${place}`, own),
    stored("sponBare", "Requires visa sponsorship", own),
  ];
  const kept = (f: FieldDescriptor, value: string, own: string, place = "the US", job = "US") =>
    rows(own, place).filter((s) => reply(f, { value, answerId: s.id }, rows(own, place), job).length).map((s) => s.id);
  const SIDES = ["Yes", "No"];
  const blank = (q: string) => {
    for (const own of SIDES) for (const v of SIDES) expect([own, v, kept(field(q), v, own)]).toEqual([own, v, []]);
  };

  it.each([
    "Do you have work authorization in the country of employment? Will you now or in the future require visa sponsorship?",
    "Do you have the right to work in the country of the position you hold? Will you require sponsorship?",
    "Can you legally work in the country? Do you require sponsorship?",
    "Do you have the right to work in your country? Do you require sponsorship in the US?",
    "Is a visa required to keep your job? Do you have the right to work in the US?",
    "Avez-vous un permis de travail dans le pays ? Avez-vous besoin d'un visa ?",
    "Haben Sie eine Arbeitserlaubnis in dem Land? Benötigen Sie ein Visum?",
    "¿Tiene permiso de trabajo en el país? ¿Necesita visado?",
    "Ha il permesso di lavoro nel paese? Ha bisogno di visto?",
    "Heeft u een werkvergunning in het land? Heeft u een visum nodig?",
    "Tem licença de trabalho no país? Precisa de visto?",
    "Do you not have the right to work in your country? Are you authorized to work in the US?",
    "Right to work in your country. Sponsorship required",
    "Sponsorship required. Right to work in your country",
    "Right to work in your country. Authorized to work in the US",
    "Do you require sponsorship? You need the right to work in your country.",
    "Please answer about the right to work in your country. Do you require sponsorship?",
    "Are you on an H-1B? Are you authorized to work in the US?",
    "Can you work in your country? Are you authorized to work in the US?",
    "Please answer for your country of residence. Are you authorized to work?",
    "Answer about the country where you live. Do you require sponsorship?",
  ])("in a label of two sentences: %s", blank);

  it.each([
    ["Do you have the right to work in the country of the position for which you are applying? Will you require sponsorship?"],
    ["Are you authorized to work in the US? Will you require sponsorship?"],
    ["Authorized to work in the US. Sponsorship required"],
  ])("and two kinds in one label have no one answer: %s", (q) => blank(q));

  const STATEMENTS = [
    "I have work authorization in the country of employment", "I have the right to work for your company", "I can legally work in the country",
    "I have the right to work in the country of the position I hold", "I can work in my country", "I am able to work without any limits here", "I have a permit", "I hold a visa", "My visa allows it",
    "Work rights in my country", "I am on an H-1B", "Permitted by my current visa",
  ];
  it.each(STATEMENTS)("in an option or a stored answer: %s", (say) => {
    for (const q of ["Are you authorized to work in the US?", "Are you authorized to work in the country where this role is based?", "Do you require visa sponsorship to work in the US?", "Do you require visa sponsorship in the US?"]) {
      for (const label of [say, `Yes, ${say}`, `No, ${say}`]) {
        const f = field(q, { options: [label, "Something else"].map((l) => ({ value: l, label: l })) });
        for (const own of SIDES) expect([q, label, own, kept(f, label, own)]).toEqual([q, label, own, []]);
      }
      for (const v of SIDES) expect([q, v, kept(field(q), v, say)]).toEqual([q, v, []]);
      expect(kept(field(q, { options: [{ value: "c", label: "Citizen" }] }), "c", say)).toEqual([]);
    }
  });

  // A thing named, not claimed: its own Yes makes it an answer, when it is the thing asked about.
  it.each([
    ["Sponsorship required", "sponsorship", ["spon", "sponBare"]],
    ["Work permit", "authorization", ["auth", "authBare"]],
    ["Right to work in the US", "authorization", ["auth", "authBare"]],
  ] as const)("but for a Yes before the thing asked about: %s", (say, kind, ids) => {
    const ask = (q: string, label: string, own: string) => kept(field(q, { options: [label, "Something else"].map((l) => ({ value: l, label: l })) }), label, own);
    const AUTH = ["Are you authorized to work in the US?", "Are you authorized to work in the country where this role is based?"];
    const SPON = ["Do you require visa sponsorship to work in the US?", "Do you require visa sponsorship in the US?"];
    for (const q of [...AUTH, ...SPON]) {
      const same = (kind === "authorization" ? AUTH : SPON).includes(q);
      expect([q, ask(q, `Yes, ${say}`, "Yes"), ask(q, `Yes, ${say}`, "No")]).toEqual([q, same ? ids : [], []]);
      for (const own of SIDES) for (const label of [say, `No, ${say}`, `Yes, ${say} in Germany`, `Yes, ${say.replace("the US", "Germany")} (Germany)`]) expect([q, label, own, ask(q, label, own)]).toEqual([q, label, own, []]);
      for (const v of SIDES) expect([q, v, kept(field(q), v, say)]).toEqual([q, v, []]);
      expect(kept(field(q, { options: [{ value: "c", label: "Citizen" }] }), "c", say)).toEqual([]);
    }
    for (const q of ["Are you not authorized to work in the US?", "Will you not require visa sponsorship in the US?"]) for (const own of SIDES) for (const label of [`Yes, ${say}`, `No, ${say}`]) expect([q, label, own, ask(q, label, own)]).toEqual([q, label, own, []]);
  });
  it("a place named after a Yes is the question's own", () => {
    const US = "Are you authorized to work in the US?";
    for (const label of ["Yes, Right to work in Germany", "Yes, German work permit", "Yes, work permit (Germany)", "Yes, right to work in the US and Germany"]) for (const own of SIDES) expect([label, own, kept(field(US, { options: [{ value: "a", label }] }), "a", own)]).toEqual([label, own, []]);
    expect(kept(field("Do you require sponsorship in the US?", { options: [{ value: "a", label: "Yes, sponsorship required in Germany" }] }), "a", "Yes")).toEqual([]);
  });

  it.each([
    ["Êtes-vous autorisé à travailler en France ?", "Avez-vous besoin d'un visa pour travailler en France ?", "France", ["J'ai un permis de travail dans le pays", "J'ai un permis de travail pour votre entreprise", "J'ai le droit de travailler dans mon pays", "Je peux travailler dans le pays", "J'ai un titre de séjour"]],
    ["Sind Sie berechtigt, in Deutschland zu arbeiten?", "Benötigen Sie ein Visum, um in Deutschland zu arbeiten?", "Germany", ["Ich habe eine Arbeitserlaubnis in dem Land", "Ich habe eine Arbeitserlaubnis für meinen Arbeitgeber", "Ich darf in meinem Land arbeiten", "Aufenthaltstitel", "Ich habe das Recht, dort zu arbeiten"]],
    ["¿Está autorizado para trabajar en España?", "¿Necesita visado para trabajar en España?", "Spain", ["Tengo permiso de trabajo en el país", "Tengo derecho a trabajar en mi país", "Puedo trabajar en el país", "Tengo residencia"]],
    ["È autorizzato a lavorare in Italia?", "Ha bisogno di visto per il lavoro in Italia?", "Italy", ["Ho un permesso di lavoro nel paese", "Ho il diritto di lavorare nel mio paese", "Posso lavorare nel paese", "Ho un permesso di soggiorno"]],
    ["Bent u gerechtigd om in Nederland te werken?", "Heeft u een visum nodig om in Nederland te werken?", "the Netherlands", ["Ik heb een werkvergunning in het land", "Ik heb het recht om in mijn land te werken", "Ik mag in het land werken", "Verblijfsvergunning"]],
    ["Está autorizado a trabalhar em Portugal?", "Precisa de visto para o trabalho em Portugal?", "Portugal", ["Tenho licença de trabalho no país", "Tenho direito a trabalhar no meu país", "Posso trabalhar no país", "Tenho autorização de residência"]],
  ] as const)("in another language's options: %s", (auth, spon, place, says) => {
    for (const q of [auth, spon]) {
      for (const say of says) {
        const f = field(q, { options: [say, "Autre"].map((l) => ({ value: l, label: l })) });
        for (const own of SIDES) expect([q, say, own, kept(f, say, own, place)]).toEqual([q, say, own, []]);
        for (const v of SIDES) expect([q, say, v, kept(field(q), v, say, place)]).toEqual([q, say, v, []]);
      }
    }
  });

  // Guards: what stays readable.
  it.each([
    "We are an equal opportunity employer. Are you authorized to work in the US?",
    "Please answer the following about work authorization. Are you authorized to work in the US?",
    "Please answer the following questions about your eligibility to work. Are you authorized to work in the US?",
    "Work authorization. Are you authorized to work in the US?",
    "Eligibility to work in the US. Are you authorized to work in the US?",
    "We cannot offer visa sponsorship for this role. Are you authorized to work in the US?",
    "Please note that this position is not eligible for visa sponsorship. Are you authorized to work in the US?",
    "Visa sponsorship is not available for this role. Are you authorized to work in the US?",
    "Applicants must have the right to work in the US. Are you authorized to work in the US?",
    "You must be authorized to work in the US. Are you authorized to work in the US?",
    "Are you authorized to work in the US? If yes, please specify your visa type.",
    "Are you authorized to work in the US? We do not sponsor visas.",
    "Note: proof of your right to work is needed. Are you authorized to work in the US?",
    "You will be required to provide proof of your right to work. Are you authorized to work in the US?",
    "This role requires travel. Are you authorized to work in the US?",
    "Nous ne proposons pas de parrainage. Êtes-vous autorisé à travailler aux États-Unis ?",
  ])("a preamble or note leaves the question its kind: %s", (q) => {
    expect(eligibilityKind(q)).toBe("authorization");
    for (const own of SIDES) expect([own, kept(field(q), own, own), kept(field(q), own === "Yes" ? "No" : "Yes", own)]).toEqual([own, ["auth", "authBare"], []]);
  });
  it("an option that has a kind is read as before; a status is not proven by a plain Yes", () => {
    const f = field(US_Q, { options: ["US citizen", "I am authorized to work in the US", "I am not authorized to work in the US"].map((l) => ({ value: l, label: l })) });
    expect([kept(f, "US citizen", "Yes"), kept(f, "I am authorized to work in the US", "Yes"), kept(f, "I am authorized to work in the US", "No"), kept(f, "I am not authorized to work in the US", "No")]).toEqual([[], ["auth", "authBare"], [], ["auth", "authBare"]]);
  });
});

describe("the candidate's own country or job, however it is written", () => {
  const ROWS = (own: string) => [stored("auth", "Authorized to work in the US", own), stored("authBare", "Legally authorized to work", own), stored("spon", "Requires visa sponsorship for US roles", own), stored("sponBare", "Requires visa sponsorship", own)];
  const nothing = (q: string) => {
    expect(eligibilityKind(q)).toBeNull();
    for (const own of ["Yes", "No"]) for (const v of ["Yes", "No"]) for (const s of ROWS(own)) expect([s.id, own, v, reply(field(q), { value: v, answerId: s.id }, ROWS(own), "US")]).toEqual([s.id, own, v, []]);
  };
  it.each([
    "Sind Sie berechtigt, in Ihrem Land zu arbeiten?", "Sind Sie berechtigt, in Ihrem Heimatland zu arbeiten?", "Haben Sie eine Arbeitserlaubnis in Ihrem Land?", "Benötigen Sie ein Visum, um in Ihrem Land zu arbeiten?",
    "Haben Sie eine Arbeitserlaubnis für Ihren Arbeitgeber?", "Benötigen Sie ein Visum für Ihre Stelle?", "Benötigen Sie ein Visum für Ihr Unternehmen?", "Haben Sie eine Arbeitserlaubnis bei Ihrer Firma?", "Sind Sie berechtigt, in Land zu arbeiten?", "Sind Sie berechtigt, in Heimatland zu arbeiten?",
    "Benötigen Sie ein Visum für die Stelle, die Sie haben?", "Haben Sie eine Arbeitserlaubnis für die Stelle, in der Sie sind?",
    "¿Está autorizado a trabajar en Su País?", "¿Está autorizado a trabajar en su país?", "¿Necesita visado para trabajar para Su Empresa?", "¿Necesita visado para Su Puesto?", "¿Necesita visado para trabajar en Su Empleo?",
    "È autorizzato a lavorare nel Suo Paese?", "È autorizzato a lavorare in Suo Paese?", "Ha bisogno di visto per il lavoro in Sua Azienda?",
    "Êtes-vous autorisé à travailler au Pays ?", "Êtes-vous autorisé à travailler en Votre Pays ?", "Avez-vous besoin d'un visa pour Votre Employeur ?", "Avez-vous besoin d'un visa pour Votre Poste ?", "Avez-vous un permis de travail pour Votre Entreprise ?",
    "Bent u gerechtigd om in Uw Land te werken?", "Bent u gerechtigd om in Uw land te werken?", "Heeft u een werkvergunning in Uw Functie?",
    "Está autorizado a trabalhar em Seu País?", "Está autorizado a trabalhar na Sua Empresa?", "Precisa de visto em Seu Emprego?",
    "Are you authorized to work in Current Location?", "Are you authorized to work in My Location?", "Are you authorized to work in Home Location?", "Are you authorized to work in Current State?", "Are you authorized to work in Home State?",
    "Do you require sponsorship (in your country)?", "Do you require sponsorship to work (in the country where you live)?", "Do you require sponsorship (for your current job)?",
  ])("has no kind: %s", nothing);

  it.each([
    "Do you require sponsorship to keep your current US job?", "Do you require sponsorship to remain in your current US role?", "Do you require sponsorship to keep your US job?", "Do you require sponsorship to continue working for your US employer?",
    "Do you require sponsorship for your current US employment?", "Do you require sponsorship to keep your current H-1B position?", "Do you require sponsorship to remain with your current American employer?", "Do you require sponsorship to keep your legal work job?", "Are you authorized to work for your current US employer?",
    "Do you require sponsorship to remain in that role in the US?", "Do you require sponsorship to continue working in that job?", "Do you require sponsorship to work in that role?",
    "Do you require sponsorship to keep the job you have?", "Do you require sponsorship to stay with the company you work for?", "Do you require sponsorship to keep the job?", "Do you require sponsorship to retain a position in the US?", "Do you require sponsorship to remain with the employer?", "Do you require sponsorship to continue in the role?", "Do you not require sponsorship to keep the job?",
  ])("has no kind, the job they have: %s", nothing);
});

describe("wordings that had a kind before the country was read strictly", () => {
  const fills = (q: string, row: PromptAnswer) => {
    const v = row.value;
    const not = v === "Yes" ? "No" : "Yes";
    return [reply(field(q), { value: v, answerId: row.id }, [row], "US").length, reply(field(q), { value: not, answerId: row.id }, [row], "US").length];
  };
  it.each([
    "the country of the position for which you are applying", "the country where the job for which you are applying is located", "the country to which you are applying for employment", "the country in which the role you are applying to is based",
    "the country the role is based in", "the country this role is located in", "the country for the position", "the country that this job is based in", "the country of the job to which you are applying", "the country in which you are applying for employment",
    "the country where the position you have applied for is located", "the country this role is in", "the country the role is for", "the country where the job is to be based", "the country for which this role is advertised", "the country you are applying for this role in", "the country you are applying in", "the country where you apply", "the country in which you apply",
  ])("the role's country: %s", (place) => {
    for (const v of ["Yes", "No"]) {
      expect(fills(`Are you legally authorized to work in ${place}?`, stored("a", "Authorized to work in the US", v))).toEqual([1, 0]);
      expect(fills(`Do you require sponsorship to work in ${place}?`, stored("s", "Requires visa sponsorship for US roles", v))).toEqual([1, 0]);
    }
  });
  it.each(["now or at any time in the future", "at any time in the future", "at this time or at any time in the future", "now or later in the future", "now or in the future", "now and in the future"])("without sponsorship %s", (time) => {
    const q = `Are you legally authorized to work in the US without sponsorship ${time}?`;
    expect(eligibilityKind(q)).toBe("both");
    for (const v of ["Yes", "No"]) expect(fills(q, stored("b", "Authorized to work in the US without sponsorship", v))).toEqual([1, 0]);
  });
  it.each([
    "Will you require your employer to sponsor you?", "Will you now or in the future require your employer to sponsor an immigration case?", "Do you require sponsorship to begin your employment in the US?", "Do you require sponsorship to start your employment in the US?",
    "Will you require sponsorship to continue working in this role?", "Will you require sponsorship to remain in the country where the role is based?", "Will you require sponsorship to continue working for our company?",
  ])("the new job: %s", (q) => {
    expect(eligibilityKind(q)).toBe("sponsorship");
    for (const v of ["Yes", "No"]) expect(fills(q, stored("s", "Requires visa sponsorship for US roles", v))).toEqual([1, 0]);
  });
  it.each([
    "Will you require your current employer to sponsor you?", "Do you require sponsorship to begin or continue your employment?", "Do you require sponsorship to start your current job?", "Will you require sponsorship for your employment?",
  ])("but not the job they have: %s", (q) => expect(eligibilityKind(q)).toBeNull());
});

describe("an option that names a status", () => {
  const Q = { auth: "Are you authorized to work in the US?", spon: "Do you require visa sponsorship to work in the US?", both: "Are you authorized to work in the US without sponsorship?" };
  const ROWS = { auth: "Authorized to work in the US", authBare: "Legally authorized to work", spon: "Requires visa sponsorship for US roles", sponBare: "Requires visa sponsorship", both: "Authorized to work in the US without sponsorship" };
  type Row = keyof typeof ROWS;
  const kept = (q: string, option: string, row: Row, value: string, extra: Partial<FieldDescriptor> = {}) =>
    reply(field(q, { options: [option, "Other"].map((l) => ({ value: l, label: l })), ...extra }), { value: option, answerId: row }, [stored(row, ROWS[row], value)], "US").length > 0;
  const all = Object.keys(ROWS) as Row[];

  it.each([
    "US citizen", "U.S. Citizen", "Citizen", "Citizen or national", "US national", "Permanent resident", "Lawful permanent resident", "US permanent resident", "Green card holder", "Green Card", "Refugee or asylee", "Canadian citizen", "EU citizen", "American", "British", "Resident", "Settled status", "Indefinite leave to remain", "US passport holder", "Dual national", "Non-citizen", "DACA recipient",
    "US person", "Naturalized", "Native born", "Born in the US", "Stamp 4", "Humanitarian parole", "Nonimmigrant", "Tribal member", "F1 student", "Indian", "Polish", "Chinese", "Français", "Deutscher", "Española", "Italiano", "Nederlander", "Portugués", "Européenne", "Schweizer",
    "I am a US citizen", "Yes, I am a US citizen", "Yes - permanent resident", "No, US citizen", "No (permanent resident)", "US citizen or permanent resident",
    "Citoyen", "Citoyenne de l'UE", "Ressortissant européen", "Résident permanent", "Carte de résident", "Réfugié",
    "Staatsbürger", "EU-Bürger", "Deutsche Staatsangehörigkeit", "Unbefristete Niederlassungserlaubnis", "Dauerhaft ansässig", "Flüchtling",
    "Ciudadano", "Ciudadana de la UE", "Residente permanente", "Nacional", "Refugiado",
    "Cittadino", "Cittadina UE", "Residente permanente", "Rifugiato",
    "Staatsburger", "EU-burger", "Permanent verblijf", "Nederlandse nationaliteit", "Vluchteling",
    "Cidadão", "Cidadã da UE", "Residente permanente", "Nacionalidade portuguesa", "Refugiado",
  ])("is not proven by a plain Yes or No, nor kept against one: %s", (option) => {
    for (const q of Object.values(Q)) for (const row of all) for (const own of ["Yes", "No"]) expect([q, row, own, kept(q, option, row, own)]).toEqual([q, row, own, false]);
    const box = (value: string, own: string) => reply(field(option, { kind: "checkbox", options: undefined, group: Q.auth }), { value, answerId: "auth" }, [stored("auth", ROWS.auth, own)], "US");
    for (const own of ["Yes", "No"]) for (const v of ["true", "false"]) expect([own, v, box(v, own)]).toEqual([own, v, []]);
    const group = (own: string) => reply(field(Q.auth, { kind: "checkboxGroup", options: [option, "Yes"].map((l) => ({ value: l, label: l })) }), { values: ["Yes", option], answerId: "auth" }, [stored("auth", ROWS.auth, own)], "US");
    expect([group("Yes"), group("No")]).toEqual([[], []]);
  });

  it.each([
    ["auth", "Yes (US citizen)", ["US citizen", "Citizen", "I am a US citizen", "Yes, I am a US citizen"], ["Permanent resident", "US national", "Canadian citizen", "EU citizen", "US citizen or permanent resident", "US citizen seeking sponsorship", "US citizen (pending)", "Not a US citizen", "No, I am a US citizen", "Green card holder"]],
    ["auth", "Yes, I am a US citizen", ["US citizen"], ["Canadian citizen"]],
    ["auth", "US citizen", ["US citizen", "Citizen"], ["Canadian citizen", "Permanent resident"]],
    ["auth", "Yes (permanent resident)", ["Permanent resident", "US permanent resident", "Lawful permanent resident"], ["US citizen", "Resident", "Canadian permanent resident"]],
    ["auth", "Yes (green card holder)", ["Green card holder", "Green card"], ["US citizen", "Permanent resident"]],
    ["authBare", "Yes (US citizen)", ["US citizen"], ["Canadian citizen"]],
    ["authBare", "Yes (permanent resident)", [], ["Permanent resident", "US permanent resident"]],
    ["auth", "Yes (Canadian citizen)", [], ["US citizen", "Citizen", "Canadian citizen"]],
    ["auth", "No (US citizen)", [], ["US citizen", "Citizen"]],
    ["auth", "Yes, not a US citizen", [], ["US citizen", "Citizen"]],
    ["auth", "Yes (US citizenship pending)", [], ["US citizen", "Citizen"]],
    ["auth", "Yes (US citizen or permanent resident)", ["US citizen or permanent resident"], ["US citizen", "Permanent resident"]],
    ["auth", "Yes (married to a US citizen)", [], ["US citizen", "Citizen"]],
    ["auth", "US citizen's spouse", [], ["US citizen", "Citizen"]],
    ["both", "Yes (US citizen)", ["US citizen"], ["Permanent resident"]],
  ] as Array<[Row, string, string[], string[]]>)("needs the same status in the stored answer (%s: %s)", (row, value, yes, no) => {
    const q = row === "both" ? Q.both : Q.auth;
    for (const o of yes) expect([o, kept(q, o, row, value)]).toEqual([o, true]);
    for (const o of no) expect([o, kept(q, o, row, value)]).toEqual([o, false]);
    expect(kept("Are you authorized to work in Canada?", "US citizen", row, value)).toBe(false);
  });

  it("the same for needing a sponsor, where the side is the other way round", () => {
    for (const o of ["US citizen", "Citizen", "No, I am a US citizen"]) expect([o, kept(Q.spon, o, "spon", "No (US citizen)")]).toEqual([o, true]);
    for (const o of ["Permanent resident", "Yes, I am a US citizen", "Canadian citizen"]) expect([o, kept(Q.spon, o, "spon", "No (US citizen)")]).toEqual([o, false]);
    for (const o of ["US citizen", "Citizen"]) expect([o, kept(Q.spon, o, "spon", "Yes (US citizen)")]).toEqual([o, false]);
    expect(kept("Will you not require sponsorship in the US?", "US citizen", "spon", "No (US citizen)")).toBe(false);
  });

  it("a stored status says that they may work there, and need no sponsor", () => {
    const says = (q: string, v: string, row: Row, value: string) => reply(field(q), { value: v, answerId: row }, [stored(row, ROWS[row], value)], "US").length > 0;
    expect([says(Q.auth, "Yes", "auth", "US citizen"), says(Q.auth, "No", "auth", "US citizen")]).toEqual([true, false]);
    expect([says(Q.spon, "Yes", "spon", "US citizen"), says(Q.spon, "No", "spon", "US citizen")]).toEqual([false, true]);
    for (const value of ["German citizen", "Not a US citizen", "US citizenship pending", "Resident"]) for (const v of ["Yes", "No"]) expect([value, v, says(Q.auth, v, "auth", value), says(Q.spon, v, "spon", value)]).toEqual([value, v, false, false]);
    expect(says("Are you not authorized to work in the US?", "No", "auth", "US citizen")).toBe(false);
  });

  it("a free text is held to the same, but for the one word Citizen", () => {
    const text = (q: string, v: string, row: Row, value: string, job: string | null = "US") => reply(field(q, { kind: "text", options: undefined }), { value: v, answerId: row }, [stored(row, ROWS[row], value)], job).length > 0;
    expect([text(Q.auth, "Citizen", "auth", "Yes"), text(Q.spon, "Citizen", "spon", "No"), text(Q.both, "Citizen", "both", "Yes")]).toEqual([true, true, true]);
    expect([text(Q.auth, "Citizen", "auth", "No"), text(Q.spon, "Citizen", "spon", "Yes"), text(Q.both, "Citizen", "both", "No")]).toEqual([false, false, false]);
    expect([text(Q.auth, "Citizen", "authBare", "Yes"), text(Q.spon, "Citizen", "sponBare", "No")]).toEqual([false, false]); // the place isn't named
    for (const v of ["US citizen", "Permanent resident", "I am a citizen", "Citizen or national", "Yes, citizen"]) expect([v, text(Q.auth, v, "auth", "Yes"), text(Q.spon, v, "spon", "No")]).toEqual([v, false, false]);
    expect([text(Q.auth, "US citizen", "auth", "Yes (US citizen)"), text(Q.auth, "Yes (US citizen)", "auth", "Yes (US citizen)"), text(Q.auth, "Yes", "auth", "Yes (US citizen)")]).toEqual([true, true, true]);
  });

  it("does not say which country the question is about", () => {
    const f = (options: string[]) => field("Do you require sponsorship in the country where this role is based?", { options: options.map((l) => ({ value: l, label: l })) });
    const run = (options: string[], v: string, label: string, value: string, job: string | null) => reply(f(options), { value: v, answerId: "a" }, [stored("a", label, value)], job).length > 0;
    for (const v of ["German citizen", "Other", "No"]) expect([v, run(["German citizen", "Other", "No"], v, "Requires visa sponsorship", "German citizen", "US")]).toEqual([v, false]);
    for (const job of ["DE", null]) for (const v of ["Yes", "No"]) expect([job, v, run(["US citizen", "Yes", "No"], v, "Requires visa sponsorship for US roles", v, job)]).toEqual([job, v, false]);
    expect(run(["US citizen", "Yes", "No"], "No", "Requires visa sponsorship for US roles", "No", "US")).toBe(true);
  });

  it("leaves plain options alone", () => {
    for (const o of ["Yes", "I am authorized to work in the US"]) expect([o, kept(Q.auth, o, "auth", "Yes (US citizen)"), kept(Q.auth, o, "auth", "Yes"), kept(Q.auth, o, "auth", "No")]).toEqual([o, true, true, false]);
  });
});

describe("a second question about something else", () => {
  const run = (q: string, own: string) => ["Yes", "No"].filter((v) => reply(field(q), { value: v, answerId: "a" }, [stored("a", "Authorized to work in the US", own), stored("s", "Requires visa sponsorship for US roles", own)], "US").length || reply(field(q), { value: v, answerId: "s" }, [stored("s", "Requires visa sponsorship for US roles", own)], "US").length);
  it.each([
    "Are you authorized to work in the US? Are you over 18?", "Are you over 18? Are you authorized to work in the US?", "Are you authorized to work in the US? Do you have a driving licence?", "Do you require sponsorship in the US? Are you willing to relocate?",
    "Do you require sponsorship to work in the US? Do you require sponsorship to work in the country where this role is based?", "Are you authorized to work in the US? Are you authorized to work in this country?", "Are you authorized to work in the US? Are you authorized to work in Germany?", "Authorized to work in the US. Authorized to work in this country",
    "Are you authorized to work in the US? Over 18?", "Are you authorized to work in the US? Which degree do you hold?", "Are you authorized to work in the US? If so, are you over 18?",
    "Are you authorized to work in the US? Are you over 18", "Are you over 18. Are you authorized to work in the US?", "Are you authorized to work in the US. Are you over 18", "Authorized to work in the US. Over 18", "Over 18. Authorized to work in the US", "Authorized to work in the US. I am willing to relocate", "Are you authorized to work in the US?\nAre you over 18", "Over 18\nAre you authorized to work in the US?",
    "I am authorized to work in the US. I am over 18", "Are you authorized to work in the US? I am over 18.",
    "Do you require sponsorship in the US (and are you over 18)?", "Do you require sponsorship in the US (are you over 18)?", "Do you require sponsorship in the US? (Are you over 18)", "Do you require sponsorship in the US (and over 18)?",
    "Êtes-vous autorisé à travailler aux États-Unis ? Avez-vous plus de 18 ans ?", "Sind Sie berechtigt, in den USA zu arbeiten? Sind Sie über 18?", "¿Está autorizado a trabajar en Estados Unidos? ¿Es mayor de edad?", "È autorizzato a lavorare negli Stati Uniti? Ha più di 18 anni?", "Bent u gerechtigd om in de VS te werken? Bent u ouder dan 18?", "Está autorizado a trabalhar nos Estados Unidos? Tem mais de 18 anos?",
    // Guards: one sentence
    "Are you authorized to work in the US and over 18?", "Are you authorized to work in the US and are you over 18?", "Are you over 18 and authorized to work in the US?", "Authorized to work in the US and over 18", "Are you authorized to work in the US, over 18 and willing to relocate?", "Are you authorized to work in the US (and over 18)?", "Are you authorized to work in the US; are you over 18?", "Are you authorized to work in the US - are you over 18?", "Are you authorized to work in the US/over 18?",
  ])("has no kind: %s", (q) => {
    expect(eligibilityKind(q)).toBeNull();
    for (const own of ["Yes", "No"]) expect([own, run(q, own)]).toEqual([own, []]);
  });

  it.each([
    "Are you authorized to work in the US? If yes, please specify.", "Are you authorized to work in the US? If yes, please specify your visa type.", "Are you authorized to work in the US? If not, please explain.", "Are you authorized to work in the US? If no, please explain?", "Are you authorized to work in the US? If so, please provide details?", "Are you authorized to work in the US? Please select one.",
    "Are you authorized to work in the US? Yes or No", "Are you authorized to work in the US? (Yes/No)", "Are you authorized to work in the US? Required", "Authorized to work in the US. Required", "Authorized to work in the US. Please select one", "Authorized to work in the US. We do not sponsor visas", "Personal information. Are you authorized to work in the US?", "We are an equal opportunity employer. Are you authorized to work in the US?",
    "Are you authorized to work in the US? Are you legally authorized to work in the US?",
  ])("but a follow-up, a helper or a heading is none: %s", (q) => {
    expect(eligibilityKind(q)).toBe("authorization");
    for (const own of ["Yes", "No"]) expect([own, run(q, own)]).toEqual([own, [own]]);
  });
});

describe("an option that says nothing", () => {
  const Q = { auth: "Are you authorized to work in the US?", spon: "Do you require visa sponsorship to work in the US?", both: "Are you authorized to work in the US without sponsorship?" };
  const ROWS = [["auth", "Authorized to work in the US"], ["authBare", "Legally authorized to work"], ["spon", "Requires visa sponsorship for US roles"], ["sponBare", "Requires visa sponsorship"], ["both", "Authorized to work in the US without sponsorship"]] as const;
  const SIDES = ["Yes", "No"];
  const list = (...labels: string[]) => labels.map((l, i) => ({ value: String(i), label: l }));
  const fills = (f: FieldDescriptor, r: Reply, own: string, rows: ReadonlyArray<readonly [string, string]> = ROWS) =>
    rows.filter(([id]) => reply(f, { ...r, answerId: id }, rows.map(([i, l]) => stored(i, l, own)), "US").length).map(([id]) => id);

  const FOURTEEN = ["Student", "L2S", "Compact of Free Association", "Other", "N/A", "Temporary", "Permanent", "Unlimited", "DNI español", "Codice fiscale", "BSN", "Frontalier", "C-Bewilligung", "Grenzgänger"];
  it.each(FOURTEEN)("is refused in every choice field: %s", (o) => {
    for (const q of Object.values(Q)) {
      for (const own of SIDES) {
        for (const kind of ["radio", "select", "combobox"] as const) expect([q, own, kind, fills(field(q, { kind, options: list("Yes", "No", o) }), { value: o }, own)]).toEqual([q, own, kind, []]);
        expect([q, own, fills(field(q, { kind: "combobox", options: undefined }), { value: o }, own)]).toEqual([q, own, []]);
        const group = field(q, { kind: "checkboxGroup", options: list("Yes", "No", o) });
        for (const values of [[o], ["Yes", o], ["No", o]]) expect([q, own, values, fills(group, { values }, own)]).toEqual([q, own, values, []]);
        for (const value of ["true", "false"]) expect([q, own, value, fills(field(o, { kind: "checkbox", options: undefined, group: q }), { value }, own)]).toEqual([q, own, value, []]);
      }
    }
  });

  const PROBED = [
    "US person", "Naturalized", "Naturalised US citizen", "Native born", "Born in the US", "Blue Card", "Stamp 4", "Humanitarian parole", "Indian", "Polish", "Canadian", "Chinese", "Français", "Deutscher", "Española", "Italiano", "Nederlander", "Portugués", "Europeo", "Européenne",
    "I hold an Irish passport", "EEA national", "ILR", "Pre-settled", "TPS", "Asylum granted", "Conditional resident", "Resident alien", "Legal resident", "Alien authorized to work", "Nonimmigrant", "Student", "H-4 EAD", "F1 student", "TN", "L2S", "Spouse of US citizen", "Tribal member",
    "Compact of Free Association", "Other", "None", "Prefer not to say", "N/A", "Temporary", "Permanent", "Unlimited", "Aufenthaltsrecht", "Titre de séjour", "DNI español", "NIE", "Codice fiscale", "BSN", "Titulaire d'un passeport", "Doppia cittadinanza", "Frontalier", "EU-onderdaan", "Schweizer",
    "C-Bewilligung", "Permis C", "Grenzgänger", "Daueraufenthalt EU",
  ];
  it.each(PROBED)("none of the 61 probed is kept for a plain answer: %s", (o) => {
    for (const q of Object.values(Q)) for (const own of SIDES) expect([q, own, fills(field(q, { options: list(o) }), { value: o }, own)]).toEqual([q, own, []]);
  });

  it.each(["Not applicable", "Non applicable", "Sans objet", "Nicht zutreffend", "Entfällt", "No aplica", "No procede", "Non applicabile", "Niet van toepassing", "N.v.t.", "Não aplicável", "Não se aplica", "n/a", "NA", "N.A."])("nor one that does not apply, though it may begin with a No: %s", (o) => {
    for (const q of Object.values(Q)) {
      for (const own of SIDES) {
        for (const kind of ["radio", "select"] as const) expect([q, own, fills(field(q, { kind, options: list("Yes", "No", o) }), { value: o }, own)]).toEqual([q, own, []]);
        for (const value of ["true", "false"]) expect([q, own, value, fills(field(o, { kind: "checkbox", options: undefined, group: q }), { value }, own)]).toEqual([q, own, value, []]);
      }
    }
  });

  describe("N/A in a list of places", () => {
    const WHERE = "In which countries are you authorized to work?";
    const US = [["auth", "Authorized to work in the US"]] as const;
    it("is the one exception", () => {
      for (const own of SIDES) {
        for (const o of ["NA", "N/A", "n/a"]) expect([own, o, fills(field(WHERE, { kind: "select", options: list("United States", "Germany", o) }), { value: o }, own, US)]).toEqual([own, o, ["auth"]]);
      }
    });
    it.each([
      [["Yes", "No", "N/A"]], [["United States", "Germany", "Other", "N/A"]], [["United States", "Germany", "Yes", "N/A"]], [["United States", "No", "N/A"]], [["I am authorized to work in Germany", "Right to work in the US", "N/A"]],
      [["German", "American", "N/A"]], [["US citizen", "Canadian citizen", "N/A"]], [["United States", "N/A"]], [["N/A"]], [["N/A", "NA"]], [["Student", "Temporary", "N/A"]],
    ])("holds in no other list: %j", (labels) => {
      for (const q of [WHERE, ...Object.values(Q)]) for (const own of SIDES) for (const kind of ["select", "radio"] as const) expect([q, own, fills(field(q, { kind, options: list(...labels) }), { value: "N/A" }, own)]).toEqual([q, own, []]);
    });
    it("nor for other words, other questions, beside a place, or on a tick box", () => {
      const places = (...more: string[]) => list("United States", "Germany", ...more);
      for (const own of SIDES) {
        for (const o of ["Not applicable", "No aplica", "Other", "None", "N.v.t."]) expect([own, o, fills(field(WHERE, { kind: "select", options: places(o) }), { value: o }, own)]).toEqual([own, o, []]);
        for (const q of [Q.spon, Q.both]) expect([own, q, fills(field(q, { kind: "select", options: places("N/A") }), { value: "N/A" }, own)]).toEqual([own, q, []]);
        expect(fills(field(WHERE, { kind: "checkboxGroup", options: places("N/A") }), { values: ["N/A", "United States"] }, own)).toEqual([]);
        for (const value of ["true", "false"]) expect(fills(field("N/A", { kind: "checkbox", options: undefined, group: WHERE }), { value }, own)).toEqual([]);
      }
    });
  });

  it("NA in a list of country codes is Namibia", () => {
    const f = field("In which countries are you authorized to work?", { kind: "select", options: list("US", "DE", "FR", "GB", "IT", "NA") });
    const run = (own: string) => reply(f, { value: "NA", answerId: "a" }, [stored("a", "Authorized to work in Namibia", own)], "NA").length;
    expect([run("Yes"), run("No")]).toEqual([1, 0]);
    for (const own of SIDES) expect(fills(f, { value: "NA" }, own)).toEqual([]);
  });

  it("leaves places, plain answers and the stored text itself", () => {
    const US = [["auth", "Authorized to work in the US"]] as const;
    const where = "In which countries are you authorized to work?";
    for (const kind of ["select", "radio"] as const) expect([fills(field(where, { kind, options: list("United States", "Germany", "Other") }), { value: "United States" }, "Yes", US), fills(field(where, { kind, options: list("United States", "Germany") }), { value: "United States" }, "No", US), fills(field(where, { kind, options: list("United States", "Germany") }), { value: "Germany" }, "Yes", US)]).toEqual([["auth"], [], []]);
    expect(fills(field(where, { kind: "checkboxGroup", options: list("United States", "Germany", "Other") }), { values: ["United States"] }, "Yes", US)).toEqual(["auth"]);
    expect(fills(field("United States", { kind: "checkbox", options: undefined, group: where }), { value: "true" }, "Yes", US)).toEqual(["auth"]);
    for (const own of SIDES) {
      for (const o of ["Yes", "No"]) expect([own, o, fills(field(Q.auth, { options: list("Yes", "No", "Other") }), { value: o }, own, US)]).toEqual([own, o, o === own ? ["auth"] : []]);
      expect(fills(field(Q.auth, { options: list(`${own}, I am authorized`, "Other") }), { value: `${own}, I am authorized` }, "Yes", US)).toEqual(own === "Yes" ? ["auth"] : []);
    }
    expect(fills(field(Q.auth, { options: list("Student", "Other") }), { value: "Student" }, "Student", US)).toEqual(["auth"]);
    expect(fills(field(Q.auth, { options: list("Student", "Other") }), { value: "Other" }, "Student", US)).toEqual([]);
  });
});

describe("a capitalised limit", () => {
  it.each([
    "Are you authorized to work in the US with Restrictions?",
    "Are you authorized to work in the US in Probation?",
    "Are you authorized to work in the US for Seasonal Roles?",
    "Are you authorized to work in the US with Conditions?",
    "Are you authorized to work in the US for Training?",
    "Are you authorized to work in the US in Limited Capacity?",
    "Are you authorized to work in the US in Temporary Roles?",
    "Are you authorized to work in the US in Student Status?",
    "Are you authorized to work in the US with RESTRICTIONS?",
  ])("is no name: %s", (q) => expect(eligibilityKind(q)).toBeNull());
  it("leaves names as they were", () => {
    for (const q of ["Are you authorized to work in New York City?", "Are you authorized to work in the US for Northwind Labs?"]) expect(eligibilityKind(q)).toBe("authorization");
  });
});

describe("never", () => {
  const SPON = (value: string) => [stored("a", "Requires visa sponsorship for US roles", value)];
  const q = "Will you require sponsorship to work in the US?";
  it.each(["Never", "never", "I will never require sponsorship", "I will never need visa sponsorship", "No, I will never require sponsorship"])("is a No to needing sponsorship: %s", (label) => {
    const f = field(q, { options: [label, "Yes"].map((l) => ({ value: l, label: l })) });
    expect([reply(f, { value: label, answerId: "a" }, SPON("No")).length, reply(f, { value: label, answerId: "a" }, SPON("Yes")).length]).toEqual([1, 0]);
    expect(reply(field(q), { value: "No", answerId: "a" }, SPON(label))).toHaveLength(1);
    expect(reply(field(q), { value: "Yes", answerId: "a" }, SPON(label))).toEqual([]);
  });
  it("is unclear beside another negation, and for another kind of question", () => {
    const f = field("Will you not require sponsorship to work in the US?", { options: [{ value: "Never", label: "Never" }] });
    for (const v of ["Yes", "No"]) expect(reply(f, { value: "Never", answerId: "a" }, SPON(v))).toEqual([]);
    const auth = field(US_Q, { options: [{ value: "Never", label: "Never" }] });
    for (const v of ["Yes", "No"]) expect(reply(auth, { value: "Never", answerId: "a" }, [stored("a", "Authorized to work in the US", v)])).toEqual([]);
  });
});

describe("employer options", () => {
  const worked = [stored("no", "Have you worked here before?", "No"), stored("yes", "Have you previously worked for us?", "Yes")];
  const options = ["No, I have never worked here", "No, I have not worked here", "Yes, I have worked here", "I have never worked here", "Yes, I have never worked here", "Not sure", "I have worked here", "I have previously worked here", "No, I have worked here", "Have worked elsewhere", "I have never worked elsewhere"].map((label) => ({ value: label, label }));
  const f = field("Have you ever worked for us?", { options });
  it("are read with their own negation", () => {
    const kept = options.map((o) => ["no", "yes"].map((id) => reply(f, { value: o.label, answerId: id }, worked).length > 0));
    expect(kept).toEqual([[true, false], [true, false], [false, true], [true, false], [false, false], [false, false], [false, true], [false, true], [false, false], [true, true], [false, false]]);
  });
});

describe("negation", () => {
  it.each([
    ["I am not authorized to work in the US", -1],
    ["Are you not authorized to work in the US?", -1],
    ["Aren't you legally authorized to work in the US?", -1],
    ["I do not require sponsorship", -1],
    ["I don't need visa sponsorship", -1],
    ["I will not now or in the future require sponsorship to work in the US", -1],
    ["I do not have the right to work in the UK", -1],
    ["I do not hold a work permit", -1],
    ["I cannot legally work in the US", -1],
    ["Are you authorized to work in the US?", 1],
    ["Are you authorized to work in the US? (We do not offer sponsorship)", 1],
    ["We do not sponsor visas. Are you authorized to work in the US?", 1],
    ["Will you now or in the future require sponsorship? Note: we do not sponsor visas for this role.", 1],
    ["Are you authorized to work in the US without restrictions?", 1],
    ["Are you able to work in the US without sponsorship?", 1],
    ["Are you authorized to work in the US? Yes or No", 1],
    // Can't be read safely
    ["I am not unable to work in the US without a visa", 0],
    ["I am not authorized to work in the US and do not require sponsorship", 0],
    ["I am authorized to work in the US and do not require sponsorship", 0],
    ["If you are not a citizen, are you authorized to work in the US?", 0],
    ["If you do not have a green card, are you authorized to work in the US?", 0],
    ["You do not need to be a citizen, but are you authorized to work in the US?", 0],
    ["I am not currently authorized but eligible to work in the US", 0],
    ["Are you unable to work in the US?", 0],
    ["Is your work authorization dependent on sponsorship?", 0],
    ["Are you authorized to work in the US without sponsorship, now or in the future?", 1],
    ["Are you authorized to work in the US without limitation?", 1],
    ["I will not need sponsorship now and in the future", -1],
    ["Are you authorized to not work in the US?", 0],
    ["Are there any restrictions on your right to work in the UK?", 0],
    ["Does your work permit expire?", 0],
    ["Do you have no right to work in the UK?", 0],
    ["Authorized to work in the US (without sponsorship)", 0],
    ["Are you authorized to work in the US (not on a visa)?", 0],
    ["Are you authorized to work in the US (or will you require sponsorship)?", 0],
    ["Je ne suis pas autorisé à travailler en France", 0],
    ["Ich habe keine Arbeitserlaubnis", 0],
    ["No necesito patrocinio de visado", 0],
    ["Non ho bisogno di visto", 0],
    ["Ik heb geen werkvergunning", 0],
    ["Não preciso de visto de trabalho", 0],
  ] as const)("%s → %s", (q, sign) => {
    expect(negation(q)).toBe(sign);
  });

  const AUTH = (value: string) => [stored("a", "Authorized to work in the US", value)];
  const SPON = (value: string) => [stored("a", "Requires visa sponsorship for US roles", value)];
  const kept = (f: FieldDescriptor, value: string, answers: PromptAnswer[], job: string | null = "US") => reply(f, { value, answerId: "a" }, answers, job).length > 0;
  const box = (label: string) => field(label, { kind: "checkbox", options: undefined });

  it("flips a tick box", () => {
    const f = box("I am not authorized to work in the US");
    expect([kept(f, "true", AUTH("Yes")), kept(f, "true", AUTH("No")), kept(f, "false", AUTH("Yes")), kept(f, "false", AUTH("No"))]).toEqual([false, true, true, false]);
    const s = box("I do not require sponsorship");
    expect([kept(s, "true", SPON("No")), kept(s, "true", SPON("Yes"))]).toEqual([true, false]);
    for (const v of ["Yes", "No"]) expect(kept(box("I am authorized to work in the US and do not require sponsorship"), "true", AUTH(v))).toBe(false);
  });

  it("flips a question", () => {
    const f = field("Are you not authorized to work in the US?");
    expect([kept(f, "Yes", AUTH("Yes")), kept(f, "No", AUTH("Yes")), kept(f, "Yes", AUTH("No")), kept(f, "No", AUTH("No"))]).toEqual([false, true, true, false]);
    // What the stored answer says can't be told, so neither can the reply's side.
    expect([kept(f, "Yes", AUTH("Citizen")), kept(f, "No", AUTH("Citizen"))]).toEqual([false, false]);
  });

  it("flips an option, and drops one that can't be read", () => {
    const options = ["I am authorized", "I am authorized to work in the US", "I am not authorized", "I am not authorized to work in the US", "Not sure", "None of the above"].map((label) => ({ value: label, label }));
    const f = field(US_Q, { options });
    for (const o of ["I am authorized", "I am authorized to work in the US"]) expect([o, kept(f, o, AUTH("Yes")), kept(f, o, AUTH("No"))]).toEqual([o, true, false]);
    for (const o of ["I am not authorized", "I am not authorized to work in the US"]) expect([o, kept(f, o, AUTH("Yes")), kept(f, o, AUTH("No"))]).toEqual([o, false, true]);
    for (const o of ["Not sure", "None of the above"]) expect([o, kept(f, o, AUTH("Yes")), kept(f, o, AUTH("No"))]).toEqual([o, false, false]);
  });

  it("reads Yes or No with a statement after it, and drops them when they disagree", () => {
    const options = ["Yes, I am authorized to work in the US", "No, I am not authorized to work in the US", "Yes, I am not authorized to work in the US", "Yes, but I will require sponsorship", "Yes, without sponsorship"].map((label) => ({ value: label, label }));
    const f = field(US_Q, { options });
    expect(options.map((o) => [kept(f, o.label, AUTH("Yes")), kept(f, o.label, AUTH("No"))])).toEqual([[true, false], [false, true], [false, false], [false, false], [false, false]]);
    const negated = field("Are you not authorized to work in the US?", { options: options.slice(0, 3) });
    expect(options.slice(0, 3).map((o) => [kept(negated, o.label, AUTH("Yes")), kept(negated, o.label, AUTH("No"))])).toEqual([[false, false], [false, false], [false, true]]);
  });

  it("reads the stored side the same way", () => {
    const NOT = (value: string) => [stored("a", "Not authorized to work in the US", value)];
    expect([kept(field(US_Q), "Yes", NOT("No")), kept(field(US_Q), "Yes", NOT("Yes")), kept(field(US_Q), "No", NOT("Yes"))]).toEqual([true, false, true]);
    expect([kept(field(US_Q), "Yes", AUTH("I am not authorized to work in the US")), kept(field(US_Q), "No", AUTH("I am not authorized to work in the US"))]).toEqual([false, true]);
    const unclear = [stored("a", "Authorized to work in the US (without sponsorship)", "Yes")];
    for (const v of ["Yes", "No"]) expect(kept(field(US_Q), v, unclear)).toBe(false);
  });

  it("is dropped in an employer question", () => {
    const worked = [stored("a", "Have you worked here before?", "No")];
    for (const v of ["Yes", "No"]) expect(kept(field("Have you never worked for us?"), v, worked)).toBe(false);
  });
});

describe("boxes labelled Yes and No", () => {
  const group = "Are you authorized to work in the US?";
  const box = (label: string, extra: Partial<FieldDescriptor> = {}) => field(label, { kind: "checkbox", options: undefined, group, ...extra });
  const kept = (f: FieldDescriptor, value: string, own: string) => reply(f, { value, answerId: "a" }, [stored("a", "Authorized to work in the US", own)]).length > 0;
  it("say what their label says when ticked, and leave no row when not", () => {
    expect([kept(box("No"), "true", "Yes"), kept(box("No"), "true", "No"), kept(box("Yes"), "true", "Yes"), kept(box("Yes"), "true", "No")]).toEqual([false, true, true, false]);
    for (const label of ["Yes", "No", "None of the above"]) for (const own of ["Yes", "No"]) expect(kept(box(label), "false", own)).toBe(false);
  });
  it("flip with a negated question", () => {
    const g = { group: "Are you not authorized to work in the US?" };
    expect([kept(box("No", g), "true", "Yes"), kept(box("Yes", g), "true", "Yes"), kept(box("Yes", g), "true", "No")]).toEqual([true, false, true]);
  });
  it("are dropped when the label can't be read", () => {
    for (const label of ["None of the above", "Not applicable"]) for (const own of ["Yes", "No"]) expect(kept(box(label), "true", own)).toBe(false);
  });
  it("hold for an employer question", () => {
    const f = box("No", { group: "Have you ever worked for us?" });
    expect(reply(f, { value: "true", answerId: "worked" })).toHaveLength(1); // the stored answer is No
    expect(reply(box("Yes", { group: "Have you ever worked for us?" }), { value: "true", answerId: "worked" })).toEqual([]);
  });
});

describe("a tick box whose question is its group's label", () => {
  const box = (label: string, extra: Partial<FieldDescriptor> = {}) => field(label, { kind: "checkbox", options: undefined, group: "Where are you authorized to work?", ...extra });
  it("follows the group's class and its own label's place", () => {
    expect(fieldClass(box("United States"))).toBe("eligibility");
    for (const origin of ["answer", "cv", "inferred"] as const) expect(reply(box("United States"), { value: "true", origin })).toEqual([]);
    expect(reply(box("United States"), { value: "true", answerId: "us" })).toEqual([]); // the stored answer is No
    expect(reply(box("United States"), { value: "false", answerId: "us" })).toMatchObject([{ use: "check" }]);
    expect(reply(box("Germany"), { value: "true", answerId: "de" })).toMatchObject([{ use: "check" }]);
    expect(reply(box("United States"), { value: "true", answerId: "de" })).toEqual([]);
    expect(fieldClass(box("As a contractor", { group: "Have you ever worked for us?" }))).toBe("employer");
  });

  it("is only for a tick box, and only when its own label has no class", () => {
    expect(fieldClass(field("City", { kind: "text", section: "Work permit" }))).toBeNull();
    expect(fieldClass(field("Salary", { section: "Work permit" }))).toBeNull();
    expect(fieldClass(box("Have you worked here before?"))).toBe("employer");
    for (const section of ["Work Experience", "Employment History", "Previous Employment", "Work Experience 2", "Education"]) expect(fieldClass(box("I currently work here", { group: section }))).toBeNull();
    // The nearest heading is not the box's question.
    for (const [label, section] of [["I am willing to travel", "Visa & Travel"], ["I am 18 or older", "Work Authorization"], ["SMS updates", "Work authorization and contact"]])
      expect(fieldClass(box(label, { group: undefined, section }))).toBeNull();
  });

  it("is found on a page", () => {
    setBody(`<fieldset><legend>Where are you authorized to work?</legend><label><input type="checkbox" name="us"> United States</label><label><input type="checkbox" name="de"> Germany</label></fieldset>`);
    expect(extractFields(document).map((f) => [f.kind, f.label, fieldClass(f)])).toEqual([
      ["checkbox", "United States", "eligibility"],
      ["checkbox", "Germany", "eligibility"],
    ]);
    setBody(`<h2>Work Authorization</h2><p id="q">Where are you authorized to work?</p>
      <div role="group" aria-labelledby="q"><label><input type="checkbox" name="a"> Germany</label></div>
      <div role="group" aria-label="Are you authorized to work in the US?"><fieldset><label><input type="checkbox" name="b"> Yes</label></fieldset></div>
      <label><input type="checkbox" name="c"> I am 18 or older</label>
      <fieldset><fieldset><legend>Visa</legend></fieldset><label><input type="checkbox" name="d"> I like tea</label></fieldset>`);
    expect(extractFields(document).map((f) => [f.label, f.group, fieldClass(f)])).toEqual([
      ["Germany", "Where are you authorized to work?", "eligibility"],
      ["Yes", "Are you authorized to work in the US?", "eligibility"],
      ["I am 18 or older", undefined, null],
      ["I like tea", undefined, null],
    ]);
  });
});

describe("employer fields", () => {
  const Q = "Have you previously worked for this company?";
  it("are kept only with a saved employer answer, always to check", () => {
    expect(reply(field(Q), { value: "No", answerId: "worked" })).toMatchObject([{ answerId: "worked", use: "check" }]);
    expect(reply(field(Q), { value: "No", answerId: "workedLearned" })).toEqual([]);
    expect(reply(field(Q), { value: "No", answerId: "us" })).toEqual([]);
    expect(reply(field(Q), { value: "No", answerId: "move" })).toEqual([]);
    expect(reply(field(Q), { value: "No" })).toEqual([]);
  });

  it.each(["cv", "inferred"] as const)("are never answered from the CV (origin %s)", (origin) => {
    expect(reply(field("Have you worked at Mizuho?"), { value: "No", origin })).toEqual([]);
    expect(reply(field("Do you have relatives working at the company?", { kind: "text", options: undefined }), { value: "None", origin })).toEqual([]);
  });

  it("drop a reply that contradicts the saved answer", () => {
    expect(reply(field(Q), { value: "Yes", answerId: "worked" })).toEqual([]);
  });
});

describe("other fields", () => {
  const missed = field("Residency situation for this role");
  it("never take a stored answer about eligibility or an employer, however they are worded", () => {
    expect(fieldClass(missed)).toBeNull();
    for (const origin of ["answer", "cv", "inferred"] as const) {
      expect(reply(missed, { value: "No", origin, answerId: "us" })).toEqual([]);
      expect(reply(missed, { value: "No", origin, answerId: "worked" })).toEqual([]);
    }
    expect(reply(field("Comments", { kind: "text", options: undefined }), { value: "German citizen", answerId: "us" })).toEqual([]);
    expect(reply(field("Have you been convicted of a felony?"), { value: "No", answerId: "bare" })).toEqual([]);
  });

  it("must say which stored answer a Yes or No comes from", () => {
    for (const answerId of [undefined, null, "a99"]) {
      expect(reply(missed, { value: "No", answerId })).toEqual([]);
      expect(reply(missed, { value: "0", answerId })).toEqual([]);
      expect(reply(field("Open to moving?", { kind: "checkbox", options: undefined }), { value: "true", answerId })).toEqual([]);
      expect(reply(field("Open to moving?", { kind: "combobox", options: undefined }), { value: "Yes", answerId })).toEqual([]);
      expect(reply(field("Open to moving?", { kind: "checkboxGroup" }), { value: null, values: ["Yes"], answerId })).toEqual([]);
    }
    expect(reply(field("Open to moving?"), { value: "Yes", answerId: "move" })).toMatchObject([{ value: "Yes", answerId: "move" }]);
    expect(reply(field("Open to moving?"), { value: "Yes", answerId: "move" })[0].use).toBeUndefined();
  });

  it("keep their answers from the CV, Claude's judgment, or a choice that isn't Yes or No", () => {
    expect(reply(field("Can you work onsite?"), { value: "Yes", origin: "inferred" })).toHaveLength(1);
    expect(reply(field("Do you have a degree?"), { value: "Yes", origin: "cv" })).toHaveLength(1);
    const options = ["Remote", "Hybrid"].map((label) => ({ value: label, label }));
    expect(reply(field("Work setup", { options }), { value: "Hybrid" })).toHaveLength(1);
    expect(reply(field("Notice period", { kind: "text", options: undefined }), { value: "2 weeks" })).toHaveLength(1);
  });
});

describe("rules", () => {
  const text = (label: string, extra: Partial<FieldDescriptor> = {}) => field(label, { kind: "text", options: undefined, ...extra });
  const ruled = (f: FieldDescriptor) => matchByRules([f], sampleProfile())[0]?.value;

  it("can't answer an eligibility or employer field", () => {
    expect(ruled(text("Does your current employer sponsor your visa?"))).toBeUndefined();
    expect(ruled(text("Do you need a visa to work in New York City?"))).toBeUndefined();
    expect(ruled(text("Name of relatives working at the company"))).toBeUndefined();
    expect(ruled(text("Name for any relatives employed here"))).toBeUndefined();
    expect(ruled(text("Name used when you previously worked for us"))).toBeUndefined();
    expect(fieldClass(text("Name used when you previously worked for us"))).toBe("employer");
    expect(ruled(text("Have you worked at Mizuho? If so, give your current title"))).toBeUndefined();
    expect(ruled(text("Work permit", { autocomplete: "organization" }))).toBeUndefined();
    expect(ruled(text("", { placeholder: "Does your current employer sponsor your visa?" }))).toBeUndefined();
  });

  it.each([
    ["Full name (as shown on your passport or visa)", "Ada Lovelace"],
    ["Full name as it appears on your visa", "Ada Lovelace"],
    ["First name, as on your work permit", "Ada"],
    ["Email used for your visa application", "ada@example.com"],
    ["Email address (for visa purposes)", "ada@example.com"],
    ["Phone number for visa correspondence", "+44 20 5550 0101"],
    ["City (as shown on your residence permit)", "London"],
    ["Full name exactly as it appears on your work permit", "Ada Lovelace"],
    ["First name exactly as on your visa or work permit", "Ada"],
    ["Email (must match your visa)", "ada@example.com"],
    ["Phone number linked to your visa application", "+44 20 5550 0101"],
    ["Email registered with your visa application", "ada@example.com"],
    ["E-Mail für Ihren Visumsantrag", "ada@example.com"],
    ["First name as it appears on your visa documents", "Ada"],
    ["Full name as per government ID or visa", "Ada Lovelace"],
  ])("still fill a profile field that mentions a permit: %s", (label, value) => {
    expect(fieldClass(text(label))).toBeNull();
    expect(ruled(text(label))).toBe(value);
  });

  it("leave the country of a permit to the stored answers", () => {
    const f = text("Country of residence permit");
    expect(ruled(f)).toBeUndefined();
    expect(fieldClass(f)).toBe("eligibility");
    expect(reply(f, { value: "United Kingdom", origin: "cv" })).toEqual([]);
  });

  it.each([
    "Name of your visa sponsor",
    "Email of your visa sponsor",
    "Email address for your visa sponsor",
    "City for which you have a work permit",
    "City for your work permit",
    "City for your visa application",
    "City on your work permit",
    "Phone number for your immigration lawyer",
    "Email address for your immigration attorney",
    "Email used for your visa application by your lawyer",
    "Phone number linked to the employer on your visa",
    "Name on the visa of your spouse",
    "Full name as on your visa and visa status",
    "Address of the company sponsoring your visa",
    "Visa status and email",
    "Do you need a visa? If so, give your address",
  ])("don't take %s for a profile field", (label) => {
    expect(fieldClass(text(label))).toBe("eligibility");
    expect(ruled(text(label))).toBeUndefined();
  });
});

describe("the request", () => {
  it("gives every stored answer its id, and asks for it back", () => {
    const req = buildMatchRequest([field(US_Q)], sampleProfile(), ANSWERS);
    expect(JSON.parse(/<your_answers>\n([\s\S]*)\n<\/your_answers>/.exec(req.user)![1])[0]).toEqual({ id: "us", question: ANSWERS[0].label, answer: ANSWERS[0].value });
    expect(req.system).toContain("answerId: when a value comes from one of <your_answers>, the id of that answer; otherwise null.");
    const answer = { fieldId: "f1", value: "x", values: null, origin: "cv", confidence: "high" };
    expect(MatchResponseSchema.safeParse({ answers: [answer] }).success).toBe(false);
    expect(MatchResponseSchema.safeParse({ answers: [{ ...answer, answerId: null }] }).success).toBe(true);
  });

  it("counts answers without source or id as saved, with ids by position", () => {
    const out = [
      { id: "a1", label: "A", value: "1", source: "saved" },
      { id: "a2", label: "B", value: "2", source: "saved" },
    ];
    expect(promptAnswers([{ label: "A", value: "1" }, { label: "B", value: "2" }])).toEqual(out);
    expect(promptAnswers(ANSWERS)).toEqual(ANSWERS);
    // Ids partly missing or repeated can't be trusted: all are given again.
    expect(promptAnswers([{ label: "A", value: "1" }, { id: "a1", label: "B", value: "2" }])).toEqual(out);
    expect(promptAnswers([{ id: "a1", label: "A", value: "1" }, { id: "a1", label: "B", value: "2" }])).toEqual(out);
  });
});

describe("usableAnswers", () => {
  const answer = (question: string, value: string, source: Answer["source"], extra: Partial<Answer> = {}): Answer => ({ question, key: answerKey(question), answer: value, source, lastUsed: 1, count: 1, ...extra });
  it("skips a learned answer to a question Settings also answers", () => {
    const saved = answer("Willing to relocate", "No", "saved");
    const learned = answer("Are you willing to relocate?", "Yes", "learned");
    const other = answer("Notice period", "2 weeks", "learned");
    expect(usableAnswers([learned, saved, other])).toEqual([saved, other]);
    expect(answersForPrompt([learned, saved]).map((a) => a.value)).toEqual(["No"]);
    expect(usableAnswers([learned, other])).toEqual([learned, other]);
  });

  it("skips it also while the Settings answer awaits confirmation, and keeps one about another country", () => {
    const saved = answer("Authorized to work in the US?", "No", "saved", { needsConfirm: true });
    const learned = answer("Are you authorized to work in the US?", "Yes", "learned");
    const canada = answer("Authorized to work in Canada?", "Yes", "learned");
    expect(usableAnswers([saved, learned, canada])).toEqual([canada]);
  });
});

describe("drafts", () => {
  it("keep an answer to a profile field that mentions a permit", () => {
    const email = { id: "mail", label: "Email used for your visa application", value: "visa@example.com", source: "saved" as const };
    const f = field("Email used for your visa application", { kind: "text", options: undefined });
    expect(reply(f, { value: email.value, answerId: "mail" }, [email])).toMatchObject([{ value: email.value, answerId: "mail" }]);
    const req = buildDraftRequest({ question: "Why us?", limit: {}, posting: "", pageTitle: "", tone: "direct", variant: "default" }, sampleProfile(), [email]);
    expect(req.user).toContain("visa@example.com");
  });

  it("leave out eligibility and employer answers", () => {
    const req = buildDraftRequest({ question: "Why us?", limit: {}, posting: "", pageTitle: "", tone: "direct", variant: "default" }, sampleProfile(), [
      ...ANSWERS,
      { label: "Notice period", value: "2 weeks" },
    ]);
    const sent = JSON.parse(/<your_answers>\n([\s\S]*)\n<\/your_answers>/.exec(req.user)![1]);
    expect(sent).toEqual([
      { question: "Willing to relocate to the US", answer: "Yes" },
      { question: "Notice period", answer: "2 weeks" },
    ]);
  });
});

describe("a Fill", () => {
  const radios = (name: string, legend: string) =>
    `<fieldset><legend>${legend}</legend><label><input type="radio" name="${name}" value="y">Yes</label><label><input type="radio" name="${name}" value="n">No</label></fieldset>`;
  const picked = (name: string) => document.querySelector<HTMLInputElement>(`input[name="${name}"]:checked`)?.value ?? "";
  const llm = (answers: Record<string, Reply>) => ({
    async matchFields(req: { user: string }) {
      const fields = JSON.parse(/<fields>\n([\s\S]*)\n<\/fields>/.exec(req.user)![1]) as Array<{ id: string; label: string }>;
      return { answers: fields.map((f) => ({ fieldId: f.id, value: null, values: null, origin: "inferred" as const, confidence: "high" as const, ...answers[f.label] })) };
    },
  });
  afterEach(() => clearSession());

  it("lists eligibility answers first, each with its reason", async () => {
    setBody(`<label for="h">Hobbies</label><input id="h">
      ${radios("worked", "Have you worked here before?")}
      ${radios("auth", US_Q)}
      ${radios("spon", "Will you require visa sponsorship?")}
      ${radios("ca", "Are you authorized to work in Canada?")}`);
    const r = await fillPage(document, {
      profile: sampleProfile(),
      extras: [
        { label: "Authorized to work in the US", value: "No" },
        { label: "Requires visa sponsorship", value: "Yes" },
        { label: "Have you worked here before?", value: "No" },
      ],
      llm: llm({
        Hobbies: { value: "Chess", confidence: "low" },
        "Have you worked here before?": { value: "No", origin: "answer", answerId: "a3" },
        [US_Q]: { value: "No", origin: "answer", answerId: "a1" },
        "Will you require visa sponsorship?": { value: "Yes", origin: "answer", answerId: "a2" },
        "Are you authorized to work in Canada?": { value: "No", origin: "answer", answerId: "a1" },
      }),
    });
    expect([picked("auth"), picked("spon"), picked("worked"), picked("ca")]).toEqual(["n", "y", "n", ""]);
    expect(r.items.map((i) => [i.label, i.status, i.reason, i.eligibility])).toEqual([
      [US_Q, "check", 'From your answer "Authorized to work in the US": check it fits this job', true],
      ["Will you require visa sponsorship?", "check", "Your saved answer doesn't say which country it's about", true],
      ["Hobbies", "check", "Claude wasn't sure", undefined],
      ["Have you worked here before?", "check", 'From your answer "Have you worked here before?": check it fits this job', undefined],
    ]);
  });

  it("takes the job's country from the page's posting", async () => {
    const page = (country: string) =>
      setBody(`<script type="application/ld+json">{"@type":"JobPosting","jobLocation":{"address":{"addressCountry":"${country}"}}}</script>${radios("auth", "Are you authorized to work in the country of this role?")}`);
    const opts = {
      profile: sampleProfile(),
      extras: [{ label: "Authorized to work in the US", value: "No" }],
      llm: llm({ "Are you authorized to work in the country of this role?": { value: "No", origin: "answer", answerId: "a1" } }),
    };
    page("US");
    await fillPage(document, opts);
    expect(picked("auth")).toBe("n");
    page("CA");
    await fillPage(document, opts);
    expect(picked("auth")).toBe("");
  });

  it("gives a learned answer less trust than one from Settings", async () => {
    setBody(radios("spon", "Will you require visa sponsorship?"));
    const answer = llm({ "Will you require visa sponsorship?": { value: "Yes", origin: "answer", answerId: "a1" } });
    await fillPage(document, { profile: sampleProfile(), extras: [{ id: "a1", source: "learned", label: "Requires visa sponsorship", value: "Yes" }], llm: answer });
    expect(picked("spon")).toBe("");
  });
});

describe("review of a file", () => {
  it("is not an eligibility answer, whatever the upload is called", () => {
    const f = field("CV and work permit", { kind: "file", options: undefined });
    const result = { filled: ["f1"], skipped: [], snapshots: {}, shown: { f1: "cv.pdf" }, targets: {} };
    const [item] = buildReview([f], [], result);
    expect(item).toMatchObject({ status: "filled", value: "cv.pdf", origin: "cv" });
    expect(item.reason).toBeUndefined();
    expect(item.eligibility).toBeUndefined();
  });
});

describe("what the panel says was remembered", () => {
  const q = { question: "Are you willing to relocate?", answer: "Yes" };
  const KEY = answerKey(q.question);
  const answer = (question: string, value: string, source: Answer["source"], extra: Partial<Answer> = {}): Answer => ({ question, key: answerKey(question), answer: value, source, lastUsed: 1, count: 1, ...extra });

  it("tells answers really stored from those Settings already has, each question once", () => {
    expect(remembered([answer("Willing to relocate", "No", "saved")], [q])).toEqual({ stored: [], kept: [KEY] });
    expect(remembered([answer("Willing to relocate", "Yes", "saved")], [q])).toEqual({ stored: [], kept: [KEY] });
    expect(remembered([answer("Willing to relocate", "Yes", "learned")], [q, { ...q, question: "Willing to relocate?" }])).toEqual({ stored: [KEY], kept: [] });
    expect(remembered([answer("Willing to relocate", "No", "learned")], [q])).toEqual({ stored: [], kept: [] });
    // Never remembered, or nothing left to key it by: Settings holds nothing either.
    expect(remembered([], [q, { question: "Are you?", answer: "Yes" }])).toEqual({ stored: [], kept: [] });
    expect(remembered([answer("Are you?", "Yes", "saved")], [{ question: "Do you?", answer: "Yes" }])).toEqual({ stored: [], kept: [] });
  });

  it("doesn't count a learned answer that still awaits confirmation", () => {
    expect(remembered([answer("Willing to relocate", "Yes", "learned", { needsConfirm: true })], [q])).toEqual({ stored: [], kept: [] });
  });

  it("counts each question of a form once, whatever was corrected since", () => {
    const add = rememberTally();
    expect(add({ stored: ["a"], kept: [] })).toEqual({ saved: 1, kept: false });
    expect(add({ stored: ["a", "b"], kept: ["c"] })).toEqual({ saved: 2, kept: false });
    expect(add({ stored: [], kept: ["c"] })).toEqual({ saved: 2, kept: false });
    const none = rememberTally();
    expect(none({ stored: [], kept: [] })).toEqual({ saved: 0, kept: false });
    expect(none({ stored: [], kept: ["c"] })).toEqual({ saved: 0, kept: true });
    expect(none({ stored: ["a"], kept: [] })).toEqual({ saved: 1, kept: false });
  });

  const shadow = () => document.getElementById("application-filler-review")!.shadowRoot!;
  const press = async (label: string) => {
    [...shadow().querySelectorAll<HTMLButtonElement>(".remember button")].find((b) => b.textContent === label)!.click();
    await vi.waitFor(() => expect(shadow().querySelector(".note")).not.toBeNull());
    return shadow().querySelector(".note")!.textContent;
  };
  const panel = (saved: number, kept = false) => {
    setBody("");
    const p = showPanel(document, [], { onFocus() {}, onUndo: () => true, onUndoAll: () => [], onRemember: async () => ({ saved, kept }) });
    p.setRemember({ mode: "ask", pending: [q] });
    return p;
  };

  it("says so when Settings already had the answer, and only then", async () => {
    panel(0, true);
    expect(await press("Remember")).toBe("Kept your answer from Settings");
    panel(0, true);
    expect(await press("Always remember")).toBe("Kept your answer from Settings");
    panel(0);
    expect(await press("Remember")).toBe("Remembered 0 answers from this form. Manage them in settings.");
    panel(0);
    expect(await press("Always remember")).toContain("remembered for next time");
    panel(1);
    expect(await press("Remember")).toBe("Remembered 1 answer from this form. Manage them in settings.");
    panel(0).setRemember({ mode: "always", saved: 0, kept: true });
    expect(shadow().querySelector(".note")!.textContent).toBe("Kept your answer from Settings");
    panel(0).setRemember({ mode: "always", saved: 0 });
    expect(shadow().querySelector(".note")!.textContent).toContain("remembered for next time");
  });
});

describe("page fields", () => {
  it("classifies a field by its label before its placeholder", () => {
    setBody(`<label for="a">City</label><input id="a" placeholder="Where do you hold a work permit?">`);
    expect(fieldClass(extractFields(document)[0])).toBeNull();
  });
});
