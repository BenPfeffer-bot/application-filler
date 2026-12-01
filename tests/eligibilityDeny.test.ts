// Eligibility text that isn't recognised as a whole blanks the field: labels, options, stored answers and free text.
import { describe, expect, it } from "vitest";
import type { PromptAnswer } from "../src/core/answers.ts";
import { eligibilityKind, negation } from "../src/core/eligibility.ts";
import type { FieldDescriptor } from "../src/core/fields.ts";
import { responseToAssignments } from "../src/core/llmMatcher.ts";

const field = (label: string, extra: Partial<FieldDescriptor> = {}): FieldDescriptor => ({
  id: "f1", kind: "radio", label, name: "", placeholder: "", autocomplete: "", required: false, section: "", currentValue: "",
  options: [{ value: "1", label: "Yes" }, { value: "0", label: "No" }], ...extra,
});
const options = (...labels: string[]) => labels.map((l) => ({ value: l, label: l }));
const ROWS = { AU: "Authorized to work in the US", AUB: "Legally authorized to work", SP: "Requires visa sponsorship for US roles", SPB: "Requires visa sponsorship", BOTH: "Authorized to work in the US without sponsorship" };
type Row = keyof typeof ROWS;
const ALL = Object.keys(ROWS) as Row[];
const SIDES = ["Yes", "No"];

function kept(f: FieldDescriptor, value: string, row: Row, own: string, job: string | null = "US", label: string = ROWS[row]): boolean {
  const answers: PromptAnswer[] = [{ id: row, label, value: own, source: "saved" }];
  return responseToAssignments([f], { answers: [{ fieldId: "f1", value, values: null, origin: "answer", confidence: "high", answerId: row }] }, null, { answers, job }).length > 0;
}
/** Every fill of a label: "row own reply". */
const fills = (f: FieldDescriptor, replies = SIDES, owns = SIDES) => ALL.flatMap((r) => owns.flatMap((o) => replies.filter((v) => kept(f, v, r, o)).map((v) => `${r} ${o} ${v}`)));
const AUTH = ["AU Yes Yes", "AU No No", "AUB Yes Yes", "AUB No No"];
const SPON = ["SP Yes Yes", "SP No No", "SPB Yes Yes", "SPB No No"];

describe("a label with a piece that isn't recognised has no kind", () => {
  it.each([
    // review finding (critical)
    "Are you authorized to work in the US? Will you now or in the future require visa sponsorship", "Do you require visa sponsorship? Are you authorized to work in the US", "Are you authorized to work in the US? Are you not authorized to work in the US",
    "Are you authorized to work in the US? Are you authorized to work in the US without sponsorship", "Do you require sponsorship. Are you authorized to work in the US?", "Are you authorized to work in the US? Sponsorship required", "Are you authorized to work in the US? I need a visa",
    "Êtes-vous autorisé à travailler aux États-Unis ? Avez-vous besoin d'un visa", "Sind Sie berechtigt, in den USA zu arbeiten? Benötigen Sie ein Visum", "¿Está autorizado a trabajar en Estados Unidos? ¿Necesita visado",
    // Critical 3
    "Are you authorized to work? (in your country)", "Are you authorized to work? In the country where you live.", "Are you authorized to work? In your current country.", "Your home country\nAre you authorized to work?", "Country of residence\nAre you authorized to work?", "Are you authorized to work? We mean your country of residence.",
    "Do you require sponsorship? To keep your current job.", "Current job. Do you require sponsorship?", "Dans votre pays. Êtes-vous autorisé à travailler ?", "In Ihrem Land. Haben Sie eine Arbeitserlaubnis?", "Su país. ¿Tiene permiso de trabajo?",
    "Please answer for where you live. Are you authorized to work?", "Please answer for the region where you live. Are you authorized to work?", "Please answer for the area you live in. Are you authorized to work?", "Think of your home country. Are you authorized to work?",
    "Avez-vous besoin d'un visa pour votre travail ?", "Avez-vous besoin d'un visa pour Votre Société ?", "Sind Sie berechtigt, in der Heimat zu arbeiten?", "Benötigen Sie ein Visum in der Heimat?", "Benötigen Sie ein Visum für Deine Stelle?", "Benötigen Sie ein Visum für Eure Stelle?", "Benötigen Sie ein Visum für Deinen Arbeitgeber?", "¿Necesita visado para trabajar en Mi Empresa?",
    // Important 1
    ...["Confirm that you are over 18.", "Kindly confirm you are over 18.", "18 or older", "Must be 18 or over", "Willing to relocate", "Have a driving licence", "You are over 18", "I consent to a background check.", "No criminal record"].map((s) => `Are you authorized to work in the US? ${s}`),
    // Minor 2, 3, 4
    "Do you require sponsorship to remain with the company?", "Do you require sponsorship to stay with the bank?", "Do you require sponsorship to maintain the job?",
    ...["elsewhere", "in another country", "where you live", "existing role", "over 18"].map((b) => `Do you require sponsorship (${b})?`),
    ...["Place of Residence", "Residence", "Current City", "Home Market"].map((p) => `Are you authorized to work in ${p}?`), "Sind Sie berechtigt, in Geburtsland zu arbeiten?", "Sind Sie berechtigt, in Wohnsitzstaat zu arbeiten?", "¿Está autorizado a trabajar en Lugar de Residencia?",
    // review findings (critical, important and minor)
    "Do you have work authorization in the country of employment? Will you now or in the future require visa sponsorship?", "Do you have the right to work in the country of the position for which you are applying? Will you require sponsorship?", "Can you legally work in the country? Do you require sponsorship?", "Do you have the right to work in your country? Do you require sponsorship in the US?", "Is a visa required to keep your job? Do you have the right to work in the US?",
    "Avez-vous un permis de travail dans le pays ? Avez-vous besoin d'un visa ?", "Haben Sie eine Arbeitserlaubnis in dem Land? Benötigen Sie ein Visum?", "¿Tiene permiso de trabajo en el país? ¿Necesita visado?", "Do you not have the right to work in your country? Are you authorized to work in the US?", "Right to work in your country. Sponsorship required",
    "Sind Sie berechtigt, in Ihrem Land zu arbeiten?", "Sind Sie berechtigt, in Ihrem Heimatland zu arbeiten?", "Haben Sie eine Arbeitserlaubnis in Ihrem Land?", "Benötigen Sie ein Visum, um in Ihrem Land zu arbeiten?", "Haben Sie eine Arbeitserlaubnis für Ihren Arbeitgeber?", "Benötigen Sie ein Visum für Ihre Stelle?", "¿Está autorizado a trabajar en Su País?", "È autorizzato a lavorare nel Suo Paese?", "Êtes-vous autorisé à travailler au Pays ?",
    "Do you require sponsorship to keep your current US job?", "Do you require sponsorship to remain in your current US role?", "Do you require sponsorship to keep your US job?", "Do you require sponsorship to continue working for your US employer?", "Do you require sponsorship for your current US employment?", "Do you require sponsorship to keep your current H-1B position?", "Do you require sponsorship to remain with your current American employer?",
    "Do you require sponsorship to remain in that role in the US?", "Do you require sponsorship to continue working in that job?", "Do you require sponsorship to keep the job you have?", "Do you require sponsorship to stay with the company you work for?", "Are you authorized to work in Current Location?", "Are you authorized to work in My Location?", "Are you authorized to work in Home Location?", "Are you authorized to work in Current State?",
    // Anywhere else in the label
    "Are you authorized to work in the US? We also ask whether you are over 18.", "We need you to be over 18. Are you authorized to work in the US?", "Are you authorized to work in the US? This role is for over 18s.", "Are you authorized to work in the US? If yes, please confirm you are over 18.", "Are you authorized to work in the US? Candidates must be over 18.", "Please answer about Canada. Are you authorized to work in the US?",
    "Are you authorized to work in the US? 18", "Are you authorized to work in the US? Visa sponsorship", "[In your country] Are you authorized to work?", "Are you authorized to work in the US? {and Canada}", "Are you (or is your spouse) authorized to work in the US?", "Are you authorized to work in the US? (Are you over 18?)", "Work authorization. Sponsorship required", "Are you authorized to work in the US? This role is for Adults Only.", "This role is for Over-18s in Winter. Are you authorized to work in the US?", "Are you authorized to work in the US (in Winter)?", "Are you authorized to work in the US? (in Seasonal)", "Other employment. Do you require sponsorship?", "You will not sponsor visas. Are you authorized to work in the US?", "My Wife does not sponsor visas. Are you over 18. Are you authorized to work in the US?", "Blah. Are you authorized to work in the US?", "Are you authorized to work in the US? Blah",
  ])("%s", (q) => {
    expect(eligibilityKind(q)).toBeNull();
    expect(fills(field(q))).toEqual([]);
  });
});

describe("a label of recognised pieces keeps its kind", () => {
  it.each([
    "Authorized to work in the US. This field is required.", "1. Authorized to work in the US", "Q1. Authorized to work in the US", "1) Authorized to work in the US", "Question 3: Are you authorized to work in the US?", "Authorized to work in the US. Thank you.", "Work authorization. Authorized to work in the US", "Work authorization\nAre you authorized to work in the US?", "Application questions. Are you authorized to work in the US?",
    "Are you authorized to work in the US? Please select one.", "Are you authorized to work in the US? * Required", "Are you authorized to work in the US? If yes, specify your visa status.", "Are you authorized to work in the US? If yes, please specify your visa status.", "Are you authorized to work in the US? If no, please explain.", "Are you authorized to work in the US? Yes or No", "Are you authorized to work in the US? Are you legally authorized to work in the US?",
    "Are you authorized to work in the US? No sponsorship is available.", "There is no sponsorship available for this role. Are you authorized to work in the US?", "Regrettably, sponsorship is not available. Are you authorized to work in the US?", "Employment is contingent upon verification of work authorization. Are you authorized to work in the US?", "The following question relates to your right to work. Are you authorized to work in the US?", "Are you authorized to work in the US? We do not sponsor visas.", "(We do not offer sponsorship) Are you authorized to work in the US?", "We are an equal opportunity employer. Are you authorized to work in the US?",
    "Are you authorized to work in the US (e.g. US citizen, green card)?", "Are you authorized to work in the US? For example, green card.", "Northwind does not sponsor visas. Are you authorized to work in the US?", "Acme Labs, Inc. cannot currently offer visa sponsorship. Are you authorized to work in the US?", "This role is in the US. Are you authorized to work in the US?", "Are you authorized to work in the US (USA)?", "Visa sponsorship. Are you authorized to work in the US?",
    // Important 3: the role's country
    "Are you authorized to work in the country where this role is based in?", "Are you authorized to work in the country in which this role is located in?", "Are you authorized to work in the country this role is based?", "Are you authorized to work in the country that this position is located?", "Are you authorized to work in the location this role is located?", "Are you authorized to work in the country where this role will be based in?",
    "Are you authorized to work in the country of the position for which you are applying?", "Are you authorized to work in the country where this role is based?",
  ])("authorization: %s", (q) => {
    expect([eligibilityKind(q), negation(q), fills(field(q))]).toEqual(["authorization", 1, AUTH]);
  });
  it.each([
    "Section 2. Requires visa sponsorship", "Application questions. Requires visa sponsorship", "Do you require sponsorship? (e.g. H-1B)", "Do you require sponsorship? For example H-1B, TN, or E-3.", "Do you require sponsorship (e.g., H-1B, etc.)?", "Work authorization. Will you require sponsorship?", "Immigration sponsorship", "Will you now or in the future require sponsorship? Note: we do not sponsor visas for this role.",
    "Will you require sponsorship to work in the country where this role is based?", "Do you require visa sponsorship to work in this country?", "Do you require visa sponsorship to work in this location?",
  ])("sponsorship: %s", (q) => {
    expect([eligibilityKind(q), negation(q), fills(field(q))]).toEqual(["sponsorship", 1, SPON]);
  });
});

describe("the section and the group's legend", () => {
  const q = "Are you authorized to work in the US?";
  it.each(["Apply for this Job", "Product Engineer", "Driftwood Analytics — Application", "Country Manager", "Work Authorization", "Visa sponsorship", "Over 18", "Personal information", q, "United States"])("are not read as a piece: %s", (section) => {
    expect(fills(field(q, { section }))).toEqual(AUTH);
  });
  it.each(["Your home country", "In the country where you live", "Your current job", "Do you require sponsorship?", "Are you not authorized to work in the US?", "Are you authorized to work in Canada?", "Canada", "Dans votre pays"])("blank the field when about another country, kind or sign: %s", (section) => {
    expect(fills(field(q, { section }))).toEqual([]);
    expect(fills(field(q, { group: section }))).toEqual([]);
  });
  it("give the place when the label has none", () => {
    const f = field("Are you legally authorized to work?", { section: "United States" });
    expect([kept(f, "Yes", "AU", "Yes", null), kept(field(f.label, { section: "Canada" }), "Yes", "AU", "Yes", "US")]).toEqual([true, false]);
  });
});

describe("an option is read as a whole", () => {
  const Q = { auth: "Are you authorized to work in the US?", spon: "Do you require visa sponsorship to work in the US?", where: "Where are you authorized to work?" };
  const choose = (q: string, o: string, kind: FieldDescriptor["kind"] = "radio") => fills(field(q, { kind, options: kind === "text" ? undefined : options(o, "Something") }), [o]).map((x) => x.split(" ").slice(0, 2).join(" "));

  it.each([
    "I am American", "I'm American", "Yes, I am American", "I am an American", "American by birth", "Outside the United States", "Outside the US", "Anywhere but the US", "Any country except the United States", "Other than the US", "Yes, outside the US", "Pending in the US", "Applied in the US", "US, temporarily", "US spouse", "Tourist in the US", "I live in the US",
    "Yes, in another country", "Yes, at my current employer", "Yes, in my home country", "Yes, elsewhere", "No, but I will in the future", "Yes, temporarily", "Yes, with a visa", "Yes, if sponsored", "No, not yet", "Yes, in the US", "Yes, until 2027", "Yes (see comments)", "No - other",
    "H-1B", "TN", "L-1", "F-1", "In H-1B", "Blue Card", "Skilled Worker visa", "US EU", "US/Canada", "United States or Canada", "in the US in Canada", "The Americas", "in Winter", "in Home Market",
    "Student", "Other", "Until 2027", "I have work authorization in the country of employment", "I have the right to work for your company", "I can legally work in the country", "I have the right to work in the country of employment", "Yes, I can legally work for your company", "I am authorized to work in the US. I am over 18.", "I am authorized to work in the US (temporarily)", "I am authorized to work in the US and Canada only",
  ])("refused: %s", (o) => {
    for (const q of Object.values(Q)) for (const kind of ["radio", "select", "text"] as const) expect([q, kind, choose(q, o, kind)]).toEqual([q, kind, []]);
  });
  it.each([
    ["Êtes-vous autorisé à travailler aux États-Unis ?", "J'ai un permis de travail dans le pays"], ["Avez-vous besoin d'un visa pour travailler aux États-Unis ?", "J'ai un permis de travail pour votre entreprise"], ["Sind Sie berechtigt, in den USA zu arbeiten?", "Ich habe eine Arbeitserlaubnis in dem Land"], ["¿Está autorizado para trabajar en Estados Unidos?", "Tengo permiso de trabajo en el país"],
  ])("refused, in another language: %s %s", (q, o) => expect(choose(q, o)).toEqual([]));

  it.each([
    [Q.auth, "Yes, right to work", ["AU Yes", "AUB Yes"]], [Q.auth, "Yes, work authorization", ["AU Yes", "AUB Yes"]], [Q.auth, "Yes, full work rights", ["AU Yes", "AUB Yes"]], [Q.auth, "Yes, I am authorized to work in the US", ["AU Yes", "AUB Yes"]], [Q.auth, "I am not authorized to work in the US", ["AU No", "AUB No"]], [Q.auth, "No, I am not authorized", ["AU No", "AUB No"]], [Q.auth, "Yes", ["AU Yes", "AUB Yes"]], [Q.auth, "Oui", ["AU Yes", "AUB Yes"]],
    [Q.spon, "No sponsorship required", ["SP No", "SPB No"]], [Q.spon, "No sponsorship needed", ["SP No", "SPB No"]], [Q.spon, "Yes, sponsorship required", ["SP Yes", "SPB Yes"]], [Q.spon, "Yes, sponsorship needed", ["SP Yes", "SPB Yes"]], [Q.spon, "I will not require sponsorship to work in the US", ["SP No", "SPB No"]], [Q.spon, "Never", ["SP No", "SPB No"]], [Q.spon, "No, sponsorship required", []], [Q.spon, "Sponsorship required", []], [Q.auth, "No sponsorship required", []], [Q.auth, "No, I am authorized", []],
    [Q.where, "United States", ["AU Yes", "AUB Yes"]], [Q.where, "In the United States", ["AU Yes", "AUB Yes"]], [Q.where, "the US", ["AU Yes", "AUB Yes"]],
  ])("%s %s", (q, o, want) => {
    expect(choose(q, o)).toEqual(want);
    expect(choose(q, o, "text")).toEqual(want);
  });

  it("a place other than the question's is refused", () => {
    const f = field("Where are you authorized to work?", { options: options("United States", "Canada", "In Mexico", "Anywhere") });
    for (const o of ["Canada", "In Mexico", "Anywhere"]) expect([o, fills(f, [o])]).toEqual([o, []]);
    expect(fills(f, ["United States"])).toEqual(["AU Yes United States", "AUB Yes United States"]);
  });

  it("a free text may be the stored text itself", () => {
    const text = field(Q.auth, { kind: "text", options: undefined });
    for (const own of ["Until 2027", "Yes, TN visa", "Student"]) expect([own, kept(text, own, "AU", own), kept(text, "Other", "AU", own)]).toEqual([own, true, false]);
    for (const v of ["Student", "Other", "Until 2027", "N/A", "TN visa"]) for (const own of SIDES) expect([v, own, kept(text, v, "AU", own), kept(text, v, "SP", own)]).toEqual([v, own, false, false]);
  });
});

describe("a stored answer", () => {
  const q = { AU: "Are you authorized to work in the US?", SP: "Do you require visa sponsorship to work in the US?" };
  const says = (row: "AU" | "SP", own: string) => SIDES.filter((v) => kept(field(q[row]), v, row, own));
  it.each(["See CV", "Other", "N/A", "Student", "Until 2027", "TBD", "Outside the US", "Pending", "Canada", "Not sure", "I have the right to work in my country", "I am authorized to work in my home country"])("that can't be read fills nothing: %s", (own) => {
    expect([says("AU", own), says("SP", own)]).toEqual([[], []]);
  });
  it.each([
    ["Yes (US citizen)", "AU", "Yes"], ["No (German citizen, EU work rights only)", "AU", "No"], ["No (Canadian citizen)", "AU", "No"], ["Yes, TN visa", "SP", "Yes"], ["No", "SP", "No"], ["Yes, green card", "AU", "Yes"], ["Yes - since 2019", "AU", "Yes"], ["No, I will not require sponsorship now or in the future", "SP", "No"], ["I am authorized to work in the US", "AU", "Yes"], ["I am not authorized to work in the US", "AU", "No"], ["Never", "SP", "No"], ["US citizen", "AU", "Yes"], ["United States", "AU", "Yes"],
  ] as const)("keeps its side, the note unread: %s", (own, row, side) => expect(says(row, own)).toEqual([side]));
  it.each([
    "Yes, in another country", "Yes, elsewhere", "Yes, abroad", "Yes, in my home country", "Yes, in the country where I live", "Yes, at my current employer", "Yes, in Canada", "No, in Canada", "Yes, but not for long", "Not yet, yes", "Yes, not yet", "Yes, in the future", "Yes, pending", "Yes, expires in 2027", "Yes, expired", "Yes, until 2027", "Oui, mais pas longtemps", "Ja, aber befristet", "Sí, pero no siempre", "Yes, outside the US",
  ])("whose note is about another country, their own job, or takes the side back is unclear: %s", (own) => {
    expect([says("AU", own), says("SP", own)]).toEqual([[], []]);
  });
  it("a status of another country is a reason for a No, not for a Yes", () => {
    expect([says("AU", "Yes (Canadian citizen)"), says("AU", "No (Canadian citizen)"), says("SP", "Yes (Canadian citizen)"), says("SP", "No (Canadian citizen)")]).toEqual([[], ["No"], ["Yes"], []]);
  });
  it("that names places is only about those", () => {
    const where = "In which countries are you authorized to work?";
    const pick = (o: string, own: string, job: string) => kept(field(where, { kind: "select", options: options("United States", "Canada") }), o, "AU", own, job, "Countries where you are authorized to work");
    expect([pick("United States", "United States", "US"), pick("United States", "Canada", "US"), pick("Canada", "Canada", "CA")]).toEqual([true, false, true]);
  });
});

// Sweeps of every addition: 0.5 to 2.5 s each, more under load from other projects, so not the 5 s default.
describe("unrecognised text never adds a fill, and never changes a side", { timeout: 30_000 }, () => {
  let seed = 5;
  const rnd = (n: number) => ((seed = (seed * 48271) % 2147483647), seed % n);
  const WORDS = ["zebra", "elsewhere", "temporarily", "only", "Canada", "your country", "spouse", "18", "not", "never", "formerly", "another", "pending", "sponsorship", "authorized", "my job", "except", "abroad", "relocate", "no", "until", "if", "unless", "permit", "visa", "Germany", "current"];
  const SENTENCES = ["Are you over 18?", "Willing to relocate", "In your country", "We mean Canada.", "I need a visa", "Not in the US", "Your current job", "Have a licence", "Do you require sponsorship", "Are you authorized to work in Canada", "Only on OPT", "Zebra lamp."];
  const spread = (text: string, add: string): string[] => {
    const w = text.split(" ");
    const at = [1, Math.floor(w.length / 2), w.length - 1].map((i) => [...w.slice(0, i), add, ...w.slice(i)].join(" "));
    return [`${add} ${text}`, `${text} ${add}`, `${add}\n${text}`, `${text}\n${add}`, `${add}. ${text}`, `${text} (${add})`, `(${add}) ${text}`, `${text.replace(/\?$/, "")} (${add})?`, `${text} [${add}]`, ...at];
  };
  const LABELS = ["Are you authorized to work in the US?", "Do you require visa sponsorship to work in the US?", "Will you now or in the future require sponsorship?", "Authorized to work in the US", "Are you authorized to work in the country where this role is based?", "Do you have the right to work in the US?", "Êtes-vous autorisé à travailler aux États-Unis ?", "Benötigen Sie ein Visum?", "Are you authorized to work in the US without sponsorship?"];
  it.each(LABELS)("label: %s", (label) => {
    const plain = new Set(fills(field(label)));
    for (const add of [...WORDS, ...SENTENCES]) for (const q of spread(label, add)) for (const x of eligibilityKind(q) ? fills(field(q)) : fills(field(q), ["Yes"], ["Yes"])) if (!plain.has(x) && !flips(add, q, label)) expect([q, x]).toEqual([q, "no new fill"]);
  });
  /** One "not" or "never" the shapes read turns the question round: then both sides of every row are the other ones. */
  const flips = (add: string, q: string, label: string) => ["not", "never"].includes(add) && negation(q) === -1 && negation(label) === 1;

  // Stronger than the above, where a fill the plain label has too is no new one.
  const UNLISTED = ["zebra", "elsewhere", "temporarily", "only", "your country", "spouse", "formerly", "another", "pending", "my job", "except", "abroad", "relocate", "until", "if", "unless", "Are you over 18?", "Willing to relocate", "In your country", "We mean Canada.", "Your current job", "Have a licence", "Only on OPT", "Zebra lamp."];
  it.each(LABELS)("an unlisted addition leaves no kind: %s", (label) => {
    expect(UNLISTED.flatMap((add) => spread(label, add)).filter((q) => eligibilityKind(q))).toEqual([]);
  });

  const OPTIONS: Array<[string, string]> = [["Are you authorized to work in the US?", "Yes"], ["Are you authorized to work in the US?", "I am authorized to work in the US"], ["Do you require visa sponsorship to work in the US?", "I will not require sponsorship to work in the US"], ["Do you require visa sponsorship to work in the US?", "No sponsorship required"], ["Where are you authorized to work?", "United States"], ["Are you authorized to work in the US?", "US citizen"], ["Are you authorized to work in the US?", "Yes, I am authorized to work in the US"]];
  const OWNS = ["Yes", "No", "Yes (US citizen)"];
  it.each(OPTIONS)("option of %s: %s", (q, o) => {
    const run = (v: string) => new Set(fills(field(q, { options: options(v, "Something") }), [v], OWNS).map((x) => x.slice(0, -v.length)));
    const plain = run(o);
    for (const add of [...WORDS, ...SENTENCES]) for (const v of spread(o, add)) {
      const opposite = ["not", "never", "no"].includes(add); // a readable negation: the other side, never both
      const got = run(v);
      for (const x of got) if (!plain.has(x)) expect([v, x, opposite && ![...got].some((y) => plain.has(y))]).toEqual([v, x, true]);
    }
  });
  it("draws from lists, in any order", () => {
    for (let i = 0; i < 150; i++) {
      const label = LABELS[rnd(LABELS.length)];
      const plain = new Set(fills(field(label)));
      const a = [...WORDS, ...SENTENCES][rnd(WORDS.length + SENTENCES.length)];
      const b = [...WORDS, ...SENTENCES][rnd(WORDS.length + SENTENCES.length)];
      const one = spread(label, a);
      const two = spread(one[rnd(one.length)], b);
      const q = two[rnd(two.length)];
      if ([a, b].some((x) => ["not", "never"].includes(x))) continue;
      for (const x of fills(field(q))) expect([q, plain.has(x)]).toEqual([q, true]);
    }
  });
});

// --- Fix round 1: text the reader can't read, notes read by an allow-list, bare rows, sections ---

const Q1 = { AU: "Are you authorized to work in the US?", SP: "Do you require visa sponsorship to work in the US?", F: "Will you now or in the future require visa sponsorship?" };
/** The sides a stored answer fills on a plain Yes/No question, for the given rows. */
const sidesFor = (q: string, own: string, rows: Row[], job: string | null = "US") => rows.flatMap((r) => SIDES.filter((v) => kept(field(q), v, r, own, job)).map((v) => `${r} ${v}`));

describe("text the reader can't read (C1)", () => {
  it.each([
    `${Q1.AU} (только в Канаде)`, `${Q1.AU} 仅限加拿大`, `${Q1.AU} (カナダのみ)`, `Только для Канады. ${Q1.AU}`, `${Q1.AU} 🇨🇦`, `${Q1.AU} (μόνο στην Ελλάδα)`, `${Q1.AU} (فقط في كندا)`,
    `${Q1.SP} (не сейчас, а в будущем)`, "Are you authorized to work 在你的国家 in the US?", `${Q1.AU} Нет`, `${Q1.AU} 🙃`, `${Q1.AU} ✈️`,
  ])("a label with it has no kind: %s", (q) => {
    expect(eligibilityKind(q)).toBeNull();
    expect(fills(field(q))).toEqual([]);
  });

  const note = "We do not sponsor visas. ";
  /** Exactly the 1,000 characters read at the end, made of whole pieces, so that the cut lands between two of them. */
  const tail = (() => {
    const helpers = ["", "Required. ", "Thanks. ", "Optional. ", "Thank you. ", "Please select one. "];
    for (let k = 0; k < 40; k++) for (const a of helpers) for (const b of helpers) for (const c of helpers) for (const d of helpers) {
      const t = `${a}${b}${c}${d}${note.repeat(k)}${Q1.AU}`;
      if (t.length === 1000) return t;
    }
    throw new Error("no tail");
  })();
  it.each(["Only answer for Canada. ", "Answer for your spouse. ", "Are you over 18? ", "Is your spouse authorized to work? ", "Required. "])("a label longer than what is read at both ends has no kind: %s", (mid) => {
    const q = `${note.repeat(40)}${mid}${tail}`;
    expect(eligibilityKind(q)).toBeNull();
    expect(fills(field(q))).toEqual([]);
  });
  it("a long label that is read whole keeps its kind", () => {
    for (const q of [`${note.repeat(10)}${Q1.AU}`, `${note.repeat(40)}${tail}`]) expect([q.length, eligibilityKind(q), fills(field(q))]).toEqual([q.length, "authorization", AUTH]);
  });

  it.each(["Работа в Канаде", "Канада", "カナダ", "🇨🇦"])("a section with it blanks the field: %s", (section) => {
    const f = field("Are you legally authorized to work?", { section });
    expect(SIDES.flatMap((own) => ALL.filter((r) => kept(f, own, r, own)))).toEqual([]);
    expect(fills(field(Q1.AU, { section }))).toEqual([]);
    expect(fills(field(Q1.AU, { group: section }))).toEqual([]);
  });

  it.each([
    [Q1.AU, "Yes (только в Канаде)"], [Q1.AU, "Yes, 仅限加拿大"], [Q1.AU, "Yes 🇨🇦"], [Q1.AU, "Да"], [Q1.AU, "Yes 🙃"], [Q1.F, "No (только в будущем)"], [Q1.SP, "No (только в будущем)"],
    ["Where are you authorized to work?", "United States 🇺🇸"], ["Where are you authorized to work?", "США"], ["Have you worked here before?", "No (только в Канаде)"], ["Immigration status in the US?", "Yes (только в Канаде)"],
  ])("an option or free text with it is never chosen: %s %s", (q, o) => {
    for (const kind of ["radio", "select", "text"] as const) {
      const f = field(q, { kind, options: kind === "text" ? undefined : options(o, "Something") });
      expect([kind, fills(f, [o])]).toEqual([kind, []]);
    }
  });
  it("unless it is the stored text itself", () => {
    const text = field(Q1.AU, { kind: "text", options: undefined });
    const own = "Yes (только в Канаде)";
    expect([kept(text, own, "AU", own), kept(text, "Yes", "AU", own), kept(text, own, "AU", "Yes"), kept(text, "Yes (только в США)", "AU", own)]).toEqual([true, false, false, false]);
  });

  it.each([
    [Q1.AU, "US citizen (по рождению)", ["AU", "AUB"]], [Q1.AU, "Yes (только в Канаде)", ["AU", "AUB"]], [Q1.AU, "Yes 🇨🇦", ["AU", "AUB"]], [Q1.AU, "United States 🇨🇦", ["AU", "AUB"]], [Q1.AU, "I am authorized to work in the US (до 2027)", ["AU", "AUB"]], [Q1.AU, "I am authorized to work in the US 🙃", ["AU", "AUB"]],
    [Q1.F, "No (до 2027)", ["SP", "SPB"]], [Q1.F, "No (2027年まで)", ["SP", "SPB"]], [Q1.SP, "No (до 2027)", ["SP", "SPB"]],
  ] as Array<[string, string, Row[]]>)("a stored answer with it is unclear: %s %s", (q, own, rows) => {
    expect(sidesFor(q, own, rows)).toEqual([]);
  });

  it("the same question asked with unread text is not the same question", () => {
    const q = "Immigration status in the US?";
    const ask = (label: string, own: string, v: string) => kept(field(label, { kind: "text", options: undefined }), v, "AU", own, "US", q);
    expect([ask(q, "Citizen", "Yes"), ask(`${q} (только в Канаде)`, "Citizen", "Yes"), ask(`${q} 🇨🇦`, "Citizen", "No")]).toEqual([true, false, false]);
  });
});

describe("a stored note after Yes or No is read by an allow-list (C2)", () => {
  it.each([
    "No (for now)", "No, for now", "No (at the moment)", "No, not at the moment", "No (OPT valid through 2027)", "No - OPT till 2027", "No (STEM OPT, H-1B later)", "No, will need H-1B later",
    "No (need sponsorship in 2026)", "No (sponsorship needed after OPT)", "No (will need it once OPT ends)", "No (need a new visa next year)", "No (eventually yes)", "No — soon yes", "No (yes after graduation)", "No (only for now)", "No (temporarily)",
    "No (H-1B transfer needed)", "No (on OPT)", "No (F-1 OPT)", "No (thru 2026)", "No (ends 2026)", "No, OPT", "No (currently on H-4 EAD)", "No, but my OPT ends in 2026", "No (TN visa)", "No, currently", "No (ask me again)", "No (as of today)", "No (through 2026)", "No (valid to 2026)",
    "Non (pour l'instant)", "Non, plus tard oui", "Non, pas pour le moment", "Nein (vorerst)", "Nein, derzeit nicht", "No (por ahora)", "No, de momento", "No (per ora)", "Nee (voorlopig)", "Não (por enquanto)",
    "No sponsorship required (for now)", "No, I do not require sponsorship at this time", "No, I do not currently require sponsorship", "No, not now", "No (2027)", "No (US citizen until 2027)",
  ])("a sponsorship No whose note defers or reverses it is unclear: %s", (own) => {
    expect(sidesFor(Q1.F, own, ["SP", "SPB"])).toEqual([]);
    expect(sidesFor(Q1.SP, own, ["SP", "SPB"])).toEqual([]);
  });
  it.each([
    "Yes (no longer)", "Yes (revoked)", "Yes (lapsed)", "Yes (formerly)", "Yes (previously)", "Yes (was)", "Yes (until recently)",
    "Yes (not really)", "Yes (actually no)", "Yes (nope)", "Yes (no)", "Yes (but no)", "Yes (kidding)",
    "Yes (with sponsorship)", "Yes, with sponsorship", "Yes (if sponsored)", "Yes (once sponsored)", "Yes (only with sponsor)", "Yes (sponsorship needed)",
    "Yes (soon)", "Yes (from 2027)", "Yes (starting 2027)", "Yes (after graduation)", "Yes (from next year)", "Yes (when my EAD arrives)", "Yes (EAD in process)", "Yes (applied)", "Yes (awaiting approval)", "Yes (in process)", "Yes (processing)",
    "Yes (tourist visa)", "Yes (B-2)", "Yes (visitor)", "Yes (H-4, no EAD)", "Yes (only for Acme)", "Yes (only at Acme Corp)", "Yes (for Acme only)", "Yes (only for my current employer)", "Yes (on OPT)", "Yes (student visa)",
    "Yes (part-time only)", "Yes (20 hours/week max)", "Yes (restricted)", "Yes (with restrictions)", "Yes (conditions apply)", "Yes (Canada too)", "Yes (and Canada)", "Yes (Kanada)",
    "Oui (plus maintenant)", "Ja (nicht mehr)", "Oui (temporairement)", "Ja (befristet)", "Yes, I am authorized to work in the US for now", "Yes, TN visa", "Yes (green card pending)", "Yes (US citizen since 2019 until 2027)",
  ])("an authorization Yes whose note reverses, defers or limits it is unclear: %s", (own) => {
    expect(sidesFor(Q1.AU, own, ["AU", "AUB"])).toEqual([]);
  });
  it("Oui/Ja notes on the question in its own language", () => {
    for (const own of ["Oui (plus maintenant)", "Oui (temporairement)"]) expect([own, sidesFor("Êtes-vous autorisé à travailler aux États-Unis ?", own, ["AU", "AUB"])]).toEqual([own, []]);
    for (const own of ["Non (pour l'instant)", "Non, plus tard oui"]) expect([own, sidesFor("Avez-vous besoin d'un visa pour travailler aux États-Unis ?", own, ["SP", "SPB"])]).toEqual([own, []]);
  });
  it.each([
    [Q1.AU, "Yes - since 2019", ["AU Yes", "AUB Yes"]], [Q1.AU, "Yes (since 2019)", ["AU Yes", "AUB Yes"]], [Q1.AU, "Yes (US citizen)", ["AU Yes", "AUB Yes"]], [Q1.AU, "Yes, green card", ["AU Yes", "AUB Yes"]], [Q1.AU, "Yes (permanent resident)", ["AU Yes", "AUB Yes"]],
    [Q1.AU, "No (Canadian citizen)", ["AU No", "AUB No"]], [Q1.AU, "No (German citizen, EU work rights only)", ["AU No", "AUB No"]], [Q1.AU, "Yes, in the US", ["AU Yes", "AUB Yes"]], [Q1.AU, "Yes (US)", ["AU Yes", "AUB Yes"]],
    [Q1.AU, "Yes, I am authorized to work in the US", ["AU Yes", "AUB Yes"]], [Q1.AU, "No, I am not authorized to work in the US", ["AU No", "AUB No"]], [Q1.AU, "Yes, I am currently authorized to work in the US", ["AU Yes", "AUB Yes"]], [Q1.AU, "Yes, I am", ["AU Yes", "AUB Yes"]], [Q1.AU, "Yes, right to work", ["AU Yes", "AUB Yes"]],
    [Q1.SP, "Yes, TN visa", ["SP Yes", "SPB Yes"]], [Q1.SP, "Yes (Canadian citizen)", ["SP Yes", "SPB Yes"]], [Q1.SP, "No (US citizen)", ["SP No", "SPB No"]], [Q1.SP, "No, green card", ["SP No", "SPB No"]],
    [Q1.F, "No, I will not require sponsorship now or in the future", ["SP No", "SPB No"]], [Q1.SP, "No sponsorship required", ["SP No", "SPB No"]], [Q1.SP, "Yes, sponsorship required", ["SP Yes", "SPB Yes"]], [Q1.SP, "No, I do not", ["SP No", "SPB No"]],
  ] as Array<[string, string, string[]]>)("a note on the allow-list keeps the side: %s %s", (q, own, want) => {
    const rows: Row[] = q === Q1.AU ? ["AU", "AUB"] : ["SP", "SPB"];
    expect(sidesFor(q, own, rows)).toEqual(want);
  });
  it.each([
    [Q1.AU, "No (US citizen)"], [Q1.AU, "No, green card"], [Q1.SP, "Yes (US citizen)"], [Q1.SP, "Yes (permanent resident)"], [Q1.SP, "No (Canadian citizen)"], [Q1.AU, "Yes (Canadian citizen)"], [Q1.AU, "No, sponsorship required"], [Q1.SP, "No, sponsorship required"],
    [Q1.AU, "Yes, I am authorized to work in Canada"], [Q1.AU, "Yes, I am not authorized to work in the US"], [Q1.SP, "No, I will require sponsorship"], [Q1.AU, "Yes, in Canada"], [Q1.AU, "Yes (since 2019, pending)"], [Q1.AU, "Yes (since last year)"],
  ] as Array<[string, string]>)("a note that contradicts the side, or another country's right for a Yes, is unclear: %s %s", (q, own) => {
    expect(sidesFor(q, own, q === Q1.AU ? ["AU", "AUB"] : ["SP", "SPB"])).toEqual([]);
  });
});

describe("a stored row whose label names no place compares its note's country with the question's (C3)", () => {
  it.each(["Yes (Canada)", "Yes, in Canada", "Yes - Canada", "Yes (Canada only)", "Yes, Canada", "Yes (EU)", "Yes (Germany)", "Yes, UK", "Yes (in the UK)", "Yes (Canadian citizen)", "Yes (UK citizen)", "Yes (EU citizen)", "Yes, EU work rights"])("authorization: %s", (own) => {
    expect(sidesFor(Q1.AU, own, ["AUB"])).toEqual([]);
    expect(sidesFor("Are you legally authorized to work?", own, ["AUB"])).toEqual([]);
  });
  it.each(["No (Canada)", "No, in Canada", "No (UK)", "No, EU citizen", "No (EU work rights)", "No (Canadian citizen)"])("sponsorship: %s", (own) => {
    expect(sidesFor(Q1.SP, own, ["SPB"])).toEqual([]);
  });
  it.each(["Oui (au Canada)", "Ja (in Kanada)", "Sí (en Canadá)"])("in another language: %s", (own) => {
    expect(sidesFor("Êtes-vous autorisé à travailler aux États-Unis ?", own, ["AU", "AUB"])).toEqual([]);
  });
  it("the question's own country in the note is kept", () => {
    expect([sidesFor(Q1.AU, "Yes (US)", ["AUB"]), sidesFor(Q1.AU, "Yes (US citizen)", ["AUB"]), sidesFor(Q1.SP, "No (US citizen)", ["SPB"]), sidesFor(Q1.AU, "Yes", ["AUB"])]).toEqual([["AUB Yes"], ["AUB Yes"], ["SPB No"], ["AUB Yes"]]);
  });
});

describe("the section's place is compared with the question, not the field's own label (I1)", () => {
  it.each(["Canada", "Applicants in Canada"])("a text field asked by its placeholder: %s", (section) => {
    const f = field("", { kind: "text", options: undefined, placeholder: Q1.AU, section });
    expect(fills(f)).toEqual([]);
    expect(fills(field("", { kind: "text", options: undefined, placeholder: Q1.AU }))).toEqual(AUTH);
  });
  it.each(["Canada", "Applicants in Canada"])("a tick box under a question legend: %s", (section) => {
    const box = (s: string) => fills(field("Yes", { kind: "checkbox", options: undefined, group: Q1.AU, section: s }), ["true", "false"]);
    expect(box(section)).toEqual([]);
    expect(box("")).toEqual(["AU Yes true", "AUB Yes true"]);
  });
});

describe("won back (Minor 1): the question's own modal, and a named sponsorship No", () => {
  const choose = (q: string, o: string, kind: FieldDescriptor["kind"] = "radio") => fills(field(q, { kind, options: kind === "text" ? undefined : options(o, "Something") }), [o]).map((x) => x.split(" ").slice(0, 2).join(" "));
  const CAN = "Can you legally work in the US?";
  it.each([
    [CAN, "Yes, I can", ["AU Yes", "AUB Yes"]], [CAN, "Yes I can", ["AU Yes", "AUB Yes"]], [CAN, "No, I cannot", ["AU No", "AUB No"]], [CAN, "No, I can't", ["AU No", "AUB No"]], [CAN, "No, I can not", ["AU No", "AUB No"]], ["Could you legally work in the US?", "Yes, I could", ["AU Yes", "AUB Yes"]],
    ["Do you need a visa to work in the US?", "No visa required", ["SP No", "SPB No"]], ["Do you need a visa to work in the US?", "No visa needed", ["SP No", "SPB No"]], ["Do you need a visa to work in the US?", "No permit required", ["SP No", "SPB No"]],
    [Q1.F, "No visa required", ["SP No", "SPB No"]], [Q1.F, "No visa needed", ["SP No", "SPB No"]], [Q1.F, "No permit required", ["SP No", "SPB No"]], [Q1.SP, "No work permit required", ["SP No", "SPB No"]],
  ] as Array<[string, string, string[]]>)("%s %s", (q, o, want) => {
    expect(choose(q, o)).toEqual(want);
    expect(choose(q, o, "text")).toEqual(want);
  });
  it.each([
    [Q1.AU, "Yes, I can"], [Q1.AU, "No, I cannot"], [Q1.SP, "Yes, I can"], [CAN, "Yes, I cannot"], [CAN, "No, I can"], [CAN, "Yes, I can in Canada"], [CAN, "Yes, I can (for now)"], ["Can you not legally work in the US?", "Yes, I can"], ["Can you legally work in Canada?", "Yes, I can work in the US"],
    [Q1.AU, "No visa required"], [Q1.AU, "No permit required"], [Q1.SP, "No visa required in Canada"], [Q1.SP, "No, visa required"], [Q1.SP, "Yes, visa required"], [Q1.SP, "Visa required"], [Q1.SP, "No visa required (for now)"], ["Will you not require visa sponsorship in the US?", "No visa required"], [Q1.SP, "No visa required now"],
    [Q1.AU, "Yes (US)"], [Q1.AU, "Yes, US"], [Q1.AU, "Yes, USA"], [Q1.AU, "Yes - USA"], [Q1.AU, "Yes, in the USA"],
  ] as Array<[string, string]>)("guard: %s %s", (q, o) => {
    expect(choose(q, o)).toEqual([]);
  });
  it("labels keep their kinds", () => {
    expect(["Visa required", "Work permit required", "Work authorization required", "Can you legally work in the US?"].map(eligibilityKind)).toEqual([null, null, null, "authorization"]);
  });
});

// --- Fix round 1b (ruling): a time word in an option, free text or stored answer without a leading Yes/No is unclear ---

describe("a time word without a leading Yes or No is unclear (1b)", () => {
  const choose = (q: string, o: string, kind: FieldDescriptor["kind"] = "radio", owns = SIDES) =>
    fills(field(q, { kind, options: kind === "text" ? undefined : options(o, "Something") }), [o], owns).map((x) => x.split(" ").slice(0, 2).join(" "));
  const FR = "Êtes-vous autorisé à travailler aux États-Unis ?", DE = "Sind Sie berechtigt, in den USA zu arbeiten?", ES = "¿Está autorizado a trabajar en Estados Unidos?", NL = "Bent u gerechtigd om in de VS te werken?";
  const FRS = "Avez-vous besoin d'un visa pour travailler aux États-Unis ?", DES = "Benötigen Sie ein Visum, um in den USA zu arbeiten?";
  const TIMED: Array<[string, string]> = [
    [Q1.F, "I do not require sponsorship now"], [Q1.F, "I do not require sponsorship at this time"], [Q1.F, "I do not currently require sponsorship"], [Q1.F, "I do not require sponsorship at present"], [Q1.F, "I will not require sponsorship now or in the future"],
    [Q1.F, "I will not require sponsorship in the future"], [Q1.SP, "I do not require sponsorship to work in the US now"], [Q1.SP, "I do not require sponsorship for now"], [Q1.F, "Not now"], [Q1.F, "Not at this time"], [Q1.F, "Not currently"], [Q1.F, "Not yet"],
    [Q1.F, "I require sponsorship now"], [Q1.F, "I will require sponsorship in the future"], [Q1.F, "Sponsorship not required at the moment"], [Q1.F, "I do not require sponsorship until 2027"], [Q1.F, "I do not require sponsorship yet"],
    [Q1.AU, "I am authorized to work in the US for now"], [Q1.AU, "I am authorized to work in the US at the moment"], [Q1.AU, "I am authorized to work in the US until 2027"], [Q1.AU, "I am not yet authorized to work in the US"], [Q1.AU, "US citizen since 2019"], [Q1.AU, "US citizen (2019)"], [Q1.AU, "United States, currently"], [Q1.AU, "Citizen now"],
    ["Where are you authorized to work?", "United States (currently)"], ["Where are you authorized to work?", "United States until 2027"], ["Immigration status in the US?", "Citizen since 2019"], ["Immigration status in the US?", "Currently a citizen"],
    [NL, "Ik heb momenteel een werkvergunning in de VS"], [NL, "Ik heb nu een werkvergunning in de VS"],
    [FRS, "Je n'ai pas besoin de visa maintenant"], [FRS, "Je n'ai pas besoin de visa pour l'instant"], [DES, "Ich benötige derzeit kein Visum"], [DES, "Ich benötige vorerst kein Visum"],
  ];
  it.each(TIMED)("an option or free text: %s %s", (q, o) => {
    for (const kind of ["radio", "select", "text"] as const) expect([kind, choose(q, o, kind)]).toEqual([kind, []]);
  });
  it.each(TIMED)("a stored answer: %s %s", (q, own) => {
    expect(sidesFor(q, own, ALL)).toEqual([]);
  });
  it("unless it is the stored text itself", () => {
    // A status ("US citizen since 2019") is held to the status rule instead: the same pure status, or blank.
    for (const own of ["I do not require sponsorship now", "I do not currently require sponsorship", "Not at this time"]) {
      const text = field(Q1.F, { kind: "text", options: undefined });
      const radio = field(Q1.F, { options: options(own, "Something") });
      expect([own, kept(text, own, "SP", own), kept(radio, own, "SP", own), kept(text, "No", "SP", own), kept(text, own, "SP", "No")]).toEqual([own, true, true, false, false]);
    }
  });
  it.each([
    [Q1.F, "No sponsorship required at present"], [Q1.F, "No visa sponsorship required now"], [Q1.F, "No sponsorship required in the future"], [Q1.F, "No sponsorship needed currently"], [Q1.F, "No, I do not require sponsorship at this time"], [Q1.F, "No, I do not currently require sponsorship"],
    [Q1.F, "Yes, I will require sponsorship in the future"], [Q1.SP, "No, I do not currently require sponsorship"], [Q1.SP, "No sponsorship required at present"], [Q1.AU, "Yes, I am authorized to work in the US for now"], [Q1.AU, "Yes, I am authorized to work in the US until 2027"], [Q1.AU, "Yes, I am currently authorized to work in the US until 2027"],
  ] as Array<[string, string]>)("after a Yes or No, a statement with a time word that doesn't say now and later alike is unclear, as in C2: %s %s", (q, o) => {
    expect(choose(q, o)).toEqual([]);
    expect(choose(q, o, "text")).toEqual([]);
  });
  it.each([
    [Q1.F, "No sponsorship required now or in the future", ["SP No", "SPB No"]], [Q1.F, "No, I will not require sponsorship now or in the future", ["SP No", "SPB No"]], [Q1.F, "No sponsorship required", ["SP No", "SPB No"]], [Q1.F, "Never", ["SP No", "SPB No"]],
    [Q1.F, "I do not require sponsorship", ["SP No", "SPB No"]], [Q1.SP, "I will not require sponsorship to work in the US", ["SP No", "SPB No"]], [Q1.AU, "I am authorized to work in the US", ["AU Yes", "AUB Yes"]], [Q1.AU, "US citizen", []],
  ] as Array<[string, string, string[]]>)("guard, no time word or one that says now and later: %s %s", (q, o, want) => {
    expect(choose(q, o)).toEqual(want);
  });
  it("guard: a stored answer without a time word keeps its side", () => {
    expect([sidesFor(Q1.F, "I do not require sponsorship", ["SP", "SPB"]), sidesFor(Q1.AU, "I am authorized to work in the US", ["AU", "AUB"]), sidesFor(Q1.F, "Never", ["SP", "SPB"])]).toEqual([["SP No", "SPB No"], ["AU Yes", "AUB Yes"], ["SP No", "SPB No"]]);
  });
  it("guard: an employer answer is not read for time words", () => {
    const q = "Have you worked here before?";
    const f = field(q, { options: options("I have previously worked here", "I have never worked here") });
    const worked = (o: string, own: string) => responseToAssignments([f], { answers: [{ fieldId: "f1", value: o, values: null, origin: "answer", confidence: "high", answerId: "w" }] }, null, { answers: [{ id: "w", label: q, value: own, source: "saved" }], job: "US" }).length > 0;
    expect([worked("I have previously worked here", "Yes"), worked("I have never worked here", "No")]).toEqual([true, true]);
  });
});

describe("a present-time word agrees with an authorization question that asks nothing about the future (1b refinement)", () => {
  const choose = (q: string, o: string, kind: FieldDescriptor["kind"] = "radio") =>
    fills(field(q, { kind, options: kind === "text" ? undefined : options(o, "Something") }), [o]).map((x) => x.split(" ").slice(0, 2).join(" "));
  const FR = "Êtes-vous autorisé à travailler aux États-Unis ?", DE = "Sind Sie berechtigt, in den USA zu arbeiten?", ES = "¿Está autorizado a trabajar en Estados Unidos?";
  const NOW = "Are you currently authorized to work in the US?";
  // "I am authorized to work in the US now": no shape reads a time after the place, so it stays unclear, as at 78fed34.
  const KEPT: Array<[string, string, string[]]> = [
    [Q1.AU, "I am currently authorized to work in the US", ["AU Yes", "AUB Yes"]], [Q1.AU, "I am presently authorized to work in the US", ["AU Yes", "AUB Yes"]],
    [Q1.AU, "I am not currently authorized to work in the US", ["AU No", "AUB No"]], [Q1.AU, "Yes, I am currently authorized to work in the US", ["AU Yes", "AUB Yes"]], [NOW, "Yes, I am currently authorized to work in the US", ["AU Yes", "AUB Yes"]], [NOW, "I am currently authorized to work in the US", ["AU Yes", "AUB Yes"]],
    [FR, "Je suis actuellement autorisé à travailler aux États-Unis", ["AU Yes", "AUB Yes"]], [FR, "Je suis autorisé à travailler aux États-Unis maintenant", ["AU Yes", "AUB Yes"]], [DE, "Ich habe derzeit eine Arbeitserlaubnis in den USA", ["AU Yes", "AUB Yes"]], [DE, "Ich bin jetzt berechtigt, in den USA zu arbeiten", ["AU Yes", "AUB Yes"]],
    [ES, "Actualmente tengo permiso de trabajo en Estados Unidos", ["AU Yes", "AUB Yes"]], [ES, "Tengo permiso de trabajo en Estados Unidos ahora", ["AU Yes", "AUB Yes"]],
  ];
  it.each(KEPT)("an option or free text keeps its claim: %s %s", (q, o, want) => {
    expect(choose(q, o)).toEqual(want);
    expect(choose(q, o, "text")).toEqual(want);
  });
  it.each(KEPT)("a stored answer keeps its claim: %s %s", (q, own, want) => {
    expect(sidesFor(q, own, ["AU", "AUB"])).toEqual(want);
  });
  it.each([
    // a limit or deferral, on the same questions
    [Q1.AU, "I am authorized to work in the US for now"], [Q1.AU, "I am currently authorized to work in the US until 2027"], [Q1.AU, "I am authorized to work in the US temporarily"], [Q1.AU, "I am not yet authorized to work in the US"], [Q1.AU, "I am currently authorized to work in the US (2027)"],
    [Q1.AU, "I am authorized to work in the US at the moment"], [Q1.AU, "I am authorized to work in the US today"], [Q1.AU, "Yes, for now"], [Q1.AU, "Yes, currently"], [FR, "Je suis autorisé à travailler aux États-Unis pour l'instant"], [ES, "Tengo permiso de trabajo en Estados Unidos por ahora"], [DE, "Ich bin vorerst berechtigt, in den USA zu arbeiten"],
    // a question with a future part, or about a sponsor
    ["Are you authorized to work in the US without sponsorship now or in the future?", "I am currently authorized to work in the US without sponsorship"], ["Are you authorized to work in the US without sponsorship now or in the future?", "Yes, I am currently authorized to work in the US without sponsorship"],
    [Q1.SP, "I do not currently require sponsorship"], [Q1.SP, "I do not require sponsorship at present"], [Q1.SP, "No, I do not currently require sponsorship"], [Q1.F, "No sponsorship required at present"], [Q1.SP, "No sponsorship required now"],
    ["Are you authorized to work in the US without sponsorship?", "I am currently authorized to work in the US without sponsorship"],
  ] as Array<[string, string]>)("guard, still unclear: %s %s", (q, o) => {
    expect(choose(q, o)).toEqual([]);
    expect(sidesFor(q, o, ALL)).toEqual([]);
  });
});
