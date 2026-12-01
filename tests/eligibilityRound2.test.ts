// Eligibility, fix round 2: visa codes in notes, qualifiers in answers and rows, a specific row
// beside a bare one, symbols and letters `norm` erases, and three win-backs.
import { describe, expect, it } from "vitest";
import type { PromptAnswer } from "../src/core/answers.ts";
import { eligibilityKind } from "../src/core/eligibility.ts";
import type { FieldDescriptor } from "../src/core/fields.ts";
import { responseToAssignments } from "../src/core/llmMatcher.ts";
import { unreadable } from "../src/core/match.ts";

const field = (label: string, extra: Partial<FieldDescriptor> = {}): FieldDescriptor => ({
  id: "f1", kind: "radio", label, name: "", placeholder: "", autocomplete: "", required: false, section: "", currentValue: "",
  options: [{ value: "1", label: "Yes" }, { value: "0", label: "No" }], ...extra,
});
const options = (...labels: string[]) => labels.map((l) => ({ value: l, label: l }));
const ROWS = { AU: "Authorized to work in the US", AUB: "Legally authorized to work", SP: "Requires visa sponsorship for US roles", SPB: "Requires visa sponsorship" };
type Row = keyof typeof ROWS;
const SIDES = ["Yes", "No"];

/** Whether a reply citing one row is kept; `rows` are all the stored answers the model was given. */
function keptWith(f: FieldDescriptor, value: string, cite: string, rows: PromptAnswer[], job: string | null = "US"): boolean {
  return responseToAssignments([f], { answers: [{ fieldId: "f1", value, values: null, origin: "answer", confidence: "high", answerId: cite }] }, null, { answers: rows, job }).length > 0;
}
const kept = (f: FieldDescriptor, value: string, row: Row, own: string, job: string | null = "US") => keptWith(f, value, row, [{ id: row, label: ROWS[row], value: own, source: "saved" }], job);
/** The sides a stored answer fills on a plain Yes/No question, for the given rows. */
const sidesFor = (q: string, own: string, rows: Row[], job: string | null = "US") => rows.flatMap((r) => SIDES.filter((v) => kept(field(q), v, r, own, job)).map((v) => `${r} ${v}`));
/** The rows and stored sides for which an option (or free text) is kept. */
const choose = (q: string, o: string, kind: FieldDescriptor["kind"] = "radio", rows: Row[] = ["AU", "AUB", "SP", "SPB"]) =>
  rows.flatMap((r) => SIDES.filter((own) => kept(field(q, { kind, options: kind === "text" ? undefined : options(o, "Something") }), o, r, own)).map((own) => `${r} ${own}`));

const A = "Are you legally authorized to work in the United States?";
const AU = "Are you authorized to work in the US?";
const F = "Will you now or in the future require visa sponsorship?";
const FH = "Will you now or in the future require sponsorship for employment visa status (e.g., H-1B visa status)?";
const S2 = "Do you require visa sponsorship to work in the US?";
const AF = "Êtes-vous autorisé à travailler aux États-Unis ?";

describe("a visa code in a stored note is never the question's place (C1)", () => {
  it.each([
    "No (H-1B)", "No, H-1B", "No - H-1B", "No, H1B", "No (F-1)", "No, F-1", "No (J-1)", "No (H-4)", "No (L-1)", "No, L-1A", "No (O-1)", "No (E-3)", "No - F1 visa", "No (F-1 visa)", "No (TN visa)", "No, TN visa", "Non (H-1B)", "Nein (H-1B)", "No (in H-1B)",
  ])("a sponsorship No: %s", (own) => {
    for (const q of [FH, S2, F]) expect([q, sidesFor(q, own, ["SP", "SPB"])]).toEqual([q, []]);
  });
  it.each(["Yes (H-4)", "Yes, H-4", "Yes, F-1", "Yes (F-1)", "Yes (J-1)", "Yes, F-1 visa", "Yes, H-1B", "Yes (L-1B)", "Yes, H4", "Yes - F1 visa", "Ja (H-1B)", "Oui (F-1)", "Sí (H-1B)", "Yes (O-1)", "Yes, E-3"])("an authorization Yes: %s", (own) => {
    expect(sidesFor(A, own, ["AU", "AUB"])).toEqual([]);
    expect(sidesFor(AU, own, ["AU", "AUB"])).toEqual([]);
  });
  it("in the question's own language", () => {
    expect([sidesFor(AF, "Oui (F-1)", ["AU", "AUB"]), sidesFor(AF, "Oui (H-1B)", ["AU", "AUB"]), sidesFor("Sind Sie berechtigt, in den USA zu arbeiten?", "Ja (H-1B)", ["AU", "AUB"])]).toEqual([[], [], []]);
  });
  it.each([
    [S2, "Yes, TN visa", ["SP Yes", "SPB Yes"]], [FH, "Yes, TN visa", ["SP Yes", "SPB Yes"]], [AU, "Yes (US)", ["AU Yes", "AUB Yes"]], [AU, "Yes, in the US", ["AU Yes", "AUB Yes"]], [S2, "No (US citizen)", ["SP No", "SPB No"]], [AU, "Yes, green card", ["AU Yes", "AUB Yes"]], [AU, "No (Canadian citizen)", ["AU No", "AUB No"]],
  ] as Array<[string, string, string[]]>)("guard: %s %s", (q, own, want) => {
    expect(sidesFor(q, own, want[0].startsWith("SP") ? ["SP", "SPB"] : ["AU", "AUB"])).toEqual(want);
  });
});

describe("a statement in an answer agrees only if the question holds every qualifier it carries (C2)", () => {
  const SPONSOR = [
    "No - I do not need sponsorship to start", "No. I do not need sponsorship to start", "No, I will not require sponsorship to start", "I do not need sponsorship to start", "I do not require sponsorship to begin employment", "I don't need a visa to start working",
    "No sponsorship needed to start", "No sponsorship required to begin employment", "No, sponsorship not needed to start", "No, I do not require a new visa", "No, I do not need sponsorship to remain in the US",
    "No, I will not require sponsorship now or in the near future", "No, I do not require sponsorship now or in the foreseeable future", "No, I will not require sponsorship at this time or in the near future", "No (not now or in the near future)", "No, I do not currently require sponsorship from a future employer",
    "No, I will not require sponsorship for a part-time role", "No, I do not require sponsorship for this role", "No, I do not require sponsorship for a part time job", "No, I do not need a visa for this role", "No, I don't need a work permit for part time", "No, I do not require sponsorship from this company",
    "No, I don't need a visa to begin employment", "No, I do not require sponsorship to start working", "No, I do not need sponsorship to begin", "No, I do not require sponsorship to obtain a visa", "No, I do not require H-1B sponsorship", "I will not require H-1B sponsorship", "No, I will not require sponsorship to continue working in the US", "No entry visa required",
  ];
  it.each(SPONSOR)("a stored sponsorship answer: %s", (own) => {
    for (const q of [F, FH, S2]) expect([q, sidesFor(q, own, ["SP", "SPB"])]).toEqual([q, []]);
  });
  const AUTHORIZE = [
    "Yes, I am authorized to work in the US part-time", "Yes, I am authorized to work part time", "Yes (authorized to work part-time)", "Yes, I am able to work part-time", "I am authorized to work in the US part-time", "I am authorized to work in the US on a part time basis",
    "Yes, I am authorized to work in the US on a part-time basis", "Yes, I can work in the US part-time", "Yes, I am authorized to work for a bank", "Yes, I am authorized to work in this role", "Yes, I am authorized to work in the US for the company",
    "Yes, I have a temporary work permit", "Yes, I have a residence permit", "Yes, I have an entry visa", "Yes, I am authorized to work in the US (H-1B)", "I am authorized to work in the US for this role", "Yes, I am allowed to work here",
  ];
  it.each(AUTHORIZE)("a stored authorization answer: %s", (own) => {
    for (const q of [A, AU]) expect([q, sidesFor(q, own, ["AU", "AUB"])]).toEqual([q, []]);
  });
  it.each(["Oui, je suis autorisé à travailler à temps partiel", "Oui (autorisé à travailler à temps partiel)", "Je suis autorisé à travailler aux États-Unis à temps partiel", "Ja, ich bin berechtigt, in Vollzeit zu arbeiten", "Oui, je suis autorisé à travailler pour ce poste", "Je suis autorisé à travailler pour ce poste"])("in another language: %s", (own) => {
    expect(sidesFor(AF, own, ["AU", "AUB"])).toEqual([]);
  });
  it("in German, a post", () => {
    const DE = "Sind Sie berechtigt, in den USA zu arbeiten?";
    expect([sidesFor(DE, "Ja, ich habe eine Arbeitserlaubnis für die Stelle", ["AU", "AUB"]), sidesFor(DE, "Ja, ich habe eine Arbeitserlaubnis in den USA", ["AU", "AUB"])]).toEqual([[], ["AU Yes", "AUB Yes"]]);
  });
  it("a name read as a place has to be a known one", () => {
    expect([sidesFor(AU, "Yes, I am authorized to work in Winter", ["AUB"]), sidesFor(AU, "I am authorized to work in Springfield", ["AUB"]), sidesFor(AU, "Yes, I am authorized to work in the United States", ["AUB"])]).toEqual([[], [], ["AUB Yes"]]);
  });
  it.each([
    [AU, "Yes, I am authorized to work in the US part-time"], [AU, "I am authorized to work in the US on a part-time basis"], [AU, "Yes, I have a temporary work permit"], [AU, "Yes, I hold a residence permit"], [AU, "Yes, I have an entry visa"], [AU, "I am authorized to work in the US for this role"],
    [F, "No, I will not require sponsorship now or in the near future"], [F, "No, I do not require sponsorship now or in the foreseeable future"], [F, "I do not currently require sponsorship from a future employer"], [F, "No, I do not currently require sponsorship from a future employer"],
    [F, "I do not need sponsorship to start"], [F, "No, I do not need sponsorship to start"], [F, "No sponsorship required to start"], [S2, "No sponsorship required for this role"], [S2, "No, I do not require a new visa"], [FH, "No, I do not require H-1B sponsorship"],
  ])("an option or free text: %s %s", (q, o) => {
    for (const kind of ["radio", "select", "text"] as const) expect([kind, choose(q, o, kind)]).toEqual([kind, []]);
  });

  it.each([
    ["Will you require sponsorship to begin employment?", "No, I do not require sponsorship to begin employment", ["SP No", "SPB No"]], ["Will you require sponsorship to begin employment?", "I do not require sponsorship to begin employment", ["SP No", "SPB No"]],
    ["Are you authorized to work in the US for this role?", "Yes, I am authorized to work in the US for this role", ["AU Yes", "AUB Yes"]], ["Are you authorized to work full time in the US?", "Yes, I am authorized to work full time", ["AU Yes", "AUB Yes"]],
    ["Are you authorized to work in the US on a part-time basis?", "Yes, I am authorized to work on a part-time basis", ["AU Yes", "AUB Yes"]], ["Are you authorized to work in the US on a part-time basis?", "I am authorized to work in the US on a part-time basis", ["AU Yes", "AUB Yes"]],
    [F, "No, I will not require sponsorship now or in the future", ["SP No", "SPB No"]], [F, "No, I will not require sponsorship from any employer", ["SP No", "SPB No"]], [F, "I do not require sponsorship", ["SP No", "SPB No"]], [F, "No sponsorship required", ["SP No", "SPB No"]], [S2, "I will not require sponsorship to work in the US", ["SP No", "SPB No"]],
    [AU, "Yes, I am authorized to work in the US", ["AU Yes", "AUB Yes"]], [A, "Yes, I am legally authorized to work in the US", ["AU Yes", "AUB Yes"]], [AU, "I am not authorized to work in the US", ["AU No", "AUB No"]], [AU, "Yes, I have a valid work permit", ["AU Yes", "AUB Yes"]], [AU, "Yes, right to work", ["AU Yes", "AUB Yes"]],
    [AU, "Yes, I am authorized to work in the US without restrictions", ["AU Yes", "AUB Yes"]], [AF, "Je suis actuellement autorisé à travailler aux États-Unis", ["AU Yes", "AUB Yes"]],
  ] as Array<[string, string, string[]]>)("guard, the question holds it or there is none: %s %s", (q, own, want) => {
    const rows: Row[] = want[0].startsWith("SP") ? ["SP", "SPB"] : ["AU", "AUB"];
    expect(sidesFor(q, own, rows)).toEqual(want);
    const side = want[0].split(" ")[1];
    expect(choose(q, own, "radio", rows)).toEqual(rows.map((r) => `${r} ${side}`));
  });
});

describe("a stored row's own qualifiers must be the question's (I1)", () => {
  const C = "Do you currently require visa sponsorship?";
  const F2 = "Will you now or in the future require visa sponsorship to work in the US?";
  const row = (q: string, label: string, own: string, reply: string, source: PromptAnswer["source"]) => keptWith(field(q), reply, "R", [{ id: "R", label, value: own, source }]);
  it.each([
    [F2, "Do you currently require visa sponsorship to work in the US?", "No"], [F2, "Will you require visa sponsorship to begin employment in the US?", "No"], [AU, "Are you authorized to work in the US part-time?", "Yes"],
    [F, C, "No"], [F, "Do you require visa sponsorship at this time?", "No"], [C, F, "Yes"], [C, F, "No"], ["Will you require visa sponsorship in the future?", C, "No"], [F, "Requires visa sponsorship now", "No"], [F, "Currently requires visa sponsorship", "No"],
    [F2, "Do you require visa sponsorship to keep working in the US?", "No"], [AU, "Are you authorized to work in the US on a full-time basis?", "Yes"], [F2, "Do you require a new visa to work in the US?", "No"], [F, "Will you require visa sponsorship in the near future?", "No"], [C, "Will you at any time require visa sponsorship?", "Yes"],
  ])("%s, row %s = %s: blank", (q, label, own) => {
    for (const source of ["saved", "learned"] as const) expect([source, row(q, label, own, own, source)]).toEqual([source, false]);
  });
  it.each([
    [F, "Do you require visa sponsorship to work in the US?", "No"], [F2, F2, "No"], [F2, F2, "Yes"], [C, C, "No"], [AU, "Are you authorized to work in the US part-time?", "Yes", "Are you authorized to work in the US part-time?"],
    [F, ROWS.SP, "No"], [F, "Will you at any time require visa sponsorship?", "No"], [F, FH, "No"], [FH, F, "Yes"], [FH, ROWS.SPB, "No"], [FH, ROWS.SP, "Yes"], [A, "Legally authorized to work in the United States", "Yes"], ["Do you require sponsorship to begin employment?", ROWS.SPB, "No"], ["Are you authorized to work full time in the US?", ROWS.AU, "Yes"],
  ])("guard: %s, row %s = %s", (q, label, own, asked = q) => {
    // A learned row whose question names no place is never used (eligibilityUse), qualifiers or not.
    const sources = /\b(?:US|United States)\b/.test(label) ? (["saved", "learned"] as const) : (["saved"] as const);
    for (const source of sources) expect([source, row(asked, label, own, own, source)]).toEqual([source, true]);
  });
});

describe("a placeless row can't override one for the question's place that disagrees or can't be read (I2)", () => {
  const S = (id: string, label: string, value: string): PromptAnswer => ({ id, label, value, source: "saved" });
  it.each([
    [AU, [S("AU", ROWS.AU, "No"), S("AUB", ROWS.AUB, "Yes")], "AUB", "Yes"], [AU, [S("AU", ROWS.AU, "Yes (only part-time)"), S("AUB", ROWS.AUB, "Yes")], "AUB", "Yes"], [AU, [S("AU", ROWS.AU, "See CV"), S("AUB", ROWS.AUB, "Yes")], "AUB", "Yes"],
    [S2, [S("SP", ROWS.SP, "Yes"), S("SPB", ROWS.SPB, "No")], "SPB", "No"], [S2, [S("SP", ROWS.SP, "No (for now)"), S("SPB", ROWS.SPB, "No")], "SPB", "No"], [A, [S("AU", "Legally authorized to work in the United States", "No"), S("AUB", ROWS.AUB, "Yes")], "AUB", "Yes"], [AU, [S("AU", "Are you not not authorized to work in the US?", "Yes"), S("AUB", ROWS.AUB, "Yes")], "AUB", "Yes"],
  ] as Array<[string, PromptAnswer[], string, string]>)("%s: blank", (q, rows, cite, reply) => {
    expect(keptWith(field(q), reply, cite, rows)).toBe(false);
  });
  it.each([
    [AU, [S("AU", ROWS.AU, "Yes"), S("AUB", ROWS.AUB, "Yes")], "AUB", "Yes"], [AU, [S("AU", ROWS.AU, "No"), S("AUB", ROWS.AUB, "No")], "AUB", "No"], [AU, [S("SP", ROWS.SP, "Yes"), S("AU", ROWS.AU, "Yes")], "AU", "Yes"],
    [AU, [S("AU", ROWS.AU, "No"), S("AUB", ROWS.AUB, "Yes")], "AU", "No"], [AU, [S("CA", "Authorized to work in Canada", "No"), S("AUB", ROWS.AUB, "Yes")], "AUB", "Yes"], [AU, [S("AU", ROWS.AU, "Yes (US citizen)"), S("AUB", ROWS.AUB, "Yes")], "AUB", "Yes"],
    [S2, [S("SP", ROWS.SP, "No"), S("SPB", ROWS.SPB, "No")], "SPB", "No"], [S2, [S("AU", ROWS.AU, "No"), S("SPB", ROWS.SPB, "Yes")], "SPB", "Yes"],
    // Only a placeless cited row is weighed against the others (the ruling's case); a cited row for the place asked stands.
    [AU, [S("AU", ROWS.AU, "Yes"), S("AUL", "Legally authorized to work in the United States", "See CV")], "AU", "Yes"],
  ] as Array<[string, PromptAnswer[], string, string]>)("guard: %s", (q, rows, cite, reply) => {
    expect(keptWith(field(q), reply, cite, rows)).toBe(true);
  });
});

describe("symbols and letters `norm` would erase are unreadable (Minor 1)", () => {
  // "†" and "‽" are punctuation (\p{Po}), not symbols: left as the ruling words it, like dashes and quotes.
  it.each(["✗", "✘", "∅", "≠", "→", "×", "⊘", "ø", "ß", "æ", "ł", "œ", "ı", "đ", "þ", "$", "€", "©"])("%s", (c) => expect(unreadable(`Yes ${c}`)).toBe(true));
  it.each(["Yes", "Yes+", "18+", "Êtes-vous autorisé à travailler aux États-Unis ?", "¿Está autorizado?", "Yes – US", "Yes (US)", "Yes / No", "Ça va", "Ñandú", "Yes, I’m authorized", "N/A", "Yes!", "1.", "Yes*"])("guard: %s", (t) => expect(unreadable(t)).toBe(false));
  it.each(["Yes ✗", "Yes (✗)", "Yes ≠ US", "Yes (∅)", "Yes → Canada", "Yes ⊘", "Yes ×", "Yes (ø)"])("an option or free text: %s", (o) => {
    for (const kind of ["radio", "text"] as const) expect([kind, choose(AU, o, kind)]).toEqual([kind, []]);
  });
  it.each(["Yes (✗)", "Yes ✘", "Yes → Canada", "Yes (ø)", "Yes (außer Kanada)", "Yes (æ)", "No ✗"])("a stored answer: %s", (own) => {
    expect(sidesFor(AU, own, ["AU", "AUB"])).toEqual([]);
    expect(sidesFor(S2, own, ["SP", "SPB"])).toEqual([]);
  });
  it("a label with one has no kind", () => {
    expect([eligibilityKind(`${AU} ✗`), eligibilityKind(`${AU} (außer Kanada)`), eligibilityKind(AU)]).toEqual([null, null, "authorization"]);
  });
});

describe("won back (Minor 2): No, never; No, not required; I have a status", () => {
  const CA = "Do you require visa sponsorship to work in Canada?";
  const NEG = "Will you not require visa sponsorship in the US?";
  it.each([
    [F, "No, never", ["SP No", "SPB No"]], [FH, "No, never", ["SP No", "SPB No"]], [F, "No, not required", ["SP No", "SPB No"]], [F, "No, not needed", ["SP No", "SPB No"]], [S2, "No, not required", ["SP No", "SPB No"]],
    [FH, "No, I have a green card", ["SP No", "SPB No"]], [FH, "No, I hold a green card", ["SP No", "SPB No"]], [A, "Yes, I have a green card", ["AU Yes", "AUB Yes"]], [A, "Yes, I hold a green card", ["AU Yes", "AUB Yes"]], [A, "I have a green card", ["AU Yes", "AUB Yes"]],
  ] as Array<[string, string, string[]]>)("a stored answer: %s %s", (q, own, want) => {
    expect(sidesFor(q, own, want[0].startsWith("SP") ? ["SP", "SPB"] : ["AU", "AUB"])).toEqual(want);
  });
  it.each([[F, "No, never"], [F, "No, not required"], [F, "No, not needed"], [S2, "No, never"]])("an option or free text: %s %s", (q, o) => {
    expect(choose(q, o, "radio", ["SP", "SPB"])).toEqual(["SP No", "SPB No"]);
    expect(choose(q, o, "text", ["SP", "SPB"])).toEqual(["SP No", "SPB No"]);
  });
  it.each([
    [F, "Yes, never", ["SP", "SPB"]], [F, "Yes, not required", ["SP", "SPB"]], [F, "Yes, not needed", ["SP", "SPB"]], [AU, "No, never", ["AU", "AUB"]], [AU, "No, not required", ["AU", "AUB"]],
    [F, "No, not required in Canada", ["SP", "SPB"]], [F, "No, never in the US", ["SP", "SPB"]], [F, "No, not required yet", ["SP", "SPB"]], [F, "No, never again", ["SP", "SPB"]],
    [A, "No, I have a green card", ["AU", "AUB"]], [CA, "No, I have a green card", ["SPB"]], [FH, "Yes, I have a green card", ["SP", "SPB"]], [A, "Yes, I have a pending green card", ["AU", "AUB"]], [A, "Yes, I have had a green card", ["AU", "AUB"]], [A, "Yes, I had a green card", ["AU", "AUB"]], [A, "Yes, I have no green card", ["AU", "AUB"]],
  ] as Array<[string, string, Row[]]>)("guard, the other side, a negated question, another kind or more said: %s %s", (q, own, rows) => {
    expect(sidesFor(q, own, rows)).toEqual([]);
    expect(choose(q, own, "radio", rows)).toEqual([]);
  });
  it("guard, a negated question: the option is unclear; a stored one is read on its own row's question", () => {
    for (const own of ["No, never", "No, not required"]) {
      expect([own, choose(NEG, own, "radio", ["SP", "SPB"]), choose(NEG, own, "text", ["SP", "SPB"])]).toEqual([own, [], []]);
      // The row "Requires visa sponsorship" says No: to "Will you not require ...?" that is a Yes.
      expect([own, sidesFor(NEG, own, ["SP", "SPB"])]).toEqual([own, ["SP Yes", "SPB Yes"]]);
    }
  });
  it("another place: a US status proves nothing there, a No to sponsorship stays one", () => {
    expect([sidesFor(CA, "No, I have a green card", ["SPB"], "CA"), sidesFor(CA, "No (green card)", ["SPB"], "CA"), sidesFor(CA, "No, never", ["SPB"], "CA")]).toEqual([[], [], ["SPB No"]]);
  });
});

describe("an answer with a qualifier the grammar reads, and the question doesn't hold, never fills (Minor 3)", () => {
  const STATEMENTS: Array<[string, string, Row[]]> = [
    [AU, "I am authorized to work in the US", ["AU", "AUB"]], [AU, "Yes, I am authorized to work in the US", ["AU", "AUB"]], [AU, "I have the right to work in the US", ["AU", "AUB"]], [AU, "Yes, I can legally work in the US", ["AU", "AUB"]],
    [F, "I will not require sponsorship", ["SP", "SPB"]], [F, "No, I will not require sponsorship", ["SP", "SPB"]], [F, "No, I do not need a visa", ["SP", "SPB"]], [F, "No sponsorship required", ["SP", "SPB"]],
  ];
  const AUTH_ADD = [" part-time", " on a full-time basis", " for this role", " in this position", " for the company", " for a bank", " here", " for Acme"];
  const SPON_ADD = [" to start", " to begin employment", " to remain in the US", " to continue working", " to obtain a visa", " for this role", " from this company", " now or in the near future", " now or in the foreseeable future", " to transfer", " for Acme"];
  it.each(STATEMENTS)("%s %s", (q, plain, rows) => {
    const side = rows[0].startsWith("SP") ? "No" : "Yes";
    expect(sidesFor(q, plain, rows)).toEqual(rows.map((r) => `${r} ${side}`));
    for (const add of rows[0].startsWith("SP") ? SPON_ADD : AUTH_ADD) {
      const text = `${plain}${add}`;
      // The grammar reads it as a statement: as a label of its own it has a kind (else it is unclear for that reason alone).
      if (!/^(?:yes|no)\b/i.test(plain)) expect([text, eligibilityKind(text)]).not.toEqual([text, null]);
      expect([text, sidesFor(q, text, rows), choose(q, text, "radio", rows), choose(q, text, "text", rows)]).toEqual([text, [], [], []]);
    }
  });
});

// --- Round 2b: a role's-country wording in an option or free text names the job's country ---

describe("an option naming the role's country agrees with the question's place when the job's country is that place (2b)", () => {
  /** Rows and stored sides for which an option (or free text) is kept, for a job in `job`. */
  const pick = (q: string, o: string, job: string | null, kind: FieldDescriptor["kind"] = "radio", rows: Row[] = ["AU", "AUB", "SP", "SPB"]) =>
    rows.flatMap((r) => SIDES.filter((own) => kept(field(q, { kind, options: kind === "text" ? undefined : options(o, "Something") }), o, r, own, job)).map((own) => `${r} ${own}`));
  const AUTH_ROLE = [
    "I have work authorization in the country where this role is based", "I have the right to work in this country", "I am authorized to work in the country for which you are applying", "I have work authorization in this location",
    "Yes, I can legally work in the country where this role is based", "I am authorized to work in the country of the position for which you are applying", "I have the right to work in the country the role is based in",
  ];
  it.each(AUTH_ROLE)("authorization, job in the US: %s", (o) => {
    for (const kind of ["radio", "text"] as const) for (const q of [AU, A]) expect([kind, q, pick(q, o, "US", kind, ["AU", "AUB"])]).toEqual([kind, q, ["AU Yes", "AUB Yes"]]);
  });
  it.each([
    ["I am not authorized to work in the country where this role is based", ["AU No", "AUB No"]], ["I do not require sponsorship in the country where this role is based", ["SP No", "SPB No"]], ["I require sponsorship in this country", ["SP Yes", "SPB Yes"]],
    ["I need a visa to work in the country where this role is based", ["SP Yes", "SPB Yes"]],
  ] as Array<[string, string[]]>)("each side keeps its own, sponsorship too: %s", (o, want) => {
    const q = want[0].startsWith("SP") ? S2 : AU;
    expect(pick(q, o, "US", "radio", want[0].startsWith("SP") ? ["SP", "SPB"] : ["AU", "AUB"])).toEqual(want);
  });
  it.each(AUTH_ROLE)("guard, job country unknown or another, or the question names more: %s", (o) => {
    expect([pick(AU, o, null), pick(AU, o, "CA"), pick("Are you authorized to work in Canada?", o, "US"), pick("Are you authorized to work in the UK or the US?", o, "US")]).toEqual([[], [], [], []]);
  });
  it.each(["I have work authorization in the country where this role is based", "I have the right to work in this country"])("a negated question reads it as the same statement about the US does: %s", (o) => {
    const NEG = "Are you not authorized to work in the US?";
    expect(pick(NEG, o, "US", "radio", ["AU", "AUB"])).toEqual(pick(NEG, "I have work authorization in the US", "US", "radio", ["AU", "AUB"]));
  });
  it.each([
    "I am authorized to work in this role", "I have the right to work in that role", "I am authorized to work for our company", "I have work authorization for our company", "I have the right to work in this state", "I am authorized to work in this region",
    "I have the right to work in the country where you are based", "I have the right to work in your country",
  ])("guard, a role, a company or a narrower place stays blank: %s", (o) => {
    expect(pick(AU, o, "US", "radio", ["AU", "AUB"])).toEqual([]);
  });
  it("guard, the other side and a status", () => {
    expect([pick(S2, "I do not require sponsorship in the country where this role is based", "US", "radio", ["SP", "SPB"]).filter((x) => x.endsWith("Yes")), pick(AU, "I am not authorized to work in this country", "US", "radio", ["AU", "AUB"]).filter((x) => x.endsWith("Yes"))]).toEqual([[], []]);
  });
  it("guard, a stored answer's role was another job: still blank", () => {
    for (const own of ["I have work authorization in the country where this role is based", "Yes, I have the right to work in this country"]) expect([own, sidesFor(AU, own, ["AU", "AUB"])]).toEqual([own, []]);
  });
});
