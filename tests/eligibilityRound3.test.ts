// Eligibility, fix round 3: every eligibility answer is to check; a whole stored
// statement names its own places; a row's time is read before its memory key; "will" is later; a question's "or" pairs;
// "employer sponsorship"; words held only by what the question asks; two placeless rows; combining marks.
import { afterEach, describe, expect, it } from "vitest";
import type { PromptAnswer } from "../src/core/answers.ts";
import { eligibilityUse, sameEligibilityQuestion } from "../src/core/eligibility.ts";
import type { FieldDescriptor } from "../src/core/fields.ts";
import { responseToAssignments, type MatchResponse } from "../src/core/llmMatcher.ts";
import { unreadable } from "../src/core/match.ts";
import { fillPage } from "../src/core/pipeline.ts";
import { clearSession } from "../src/core/review.ts";
import { showPanel } from "../src/ui/panel.ts";
import { sampleProfile, setBody } from "./helpers.ts";

const field = (label: string, extra: Partial<FieldDescriptor> = {}): FieldDescriptor => ({
  id: "f1", kind: "radio", label, name: "", placeholder: "", autocomplete: "", required: false, section: "", currentValue: "",
  options: [{ value: "1", label: "Yes" }, { value: "0", label: "No" }], ...extra,
});
const options = (...labels: string[]) => labels.map((l) => ({ value: l, label: l }));
const ROWS = { AU: "Authorized to work in the US", AUB: "Legally authorized to work", SP: "Requires visa sponsorship for US roles", SPB: "Requires visa sponsorship" };
type Row = keyof typeof ROWS;
const SIDES = ["Yes", "No"];

/** The assignments a reply citing one row gives; `rows` are all the stored answers the model was given. */
function assigned(f: FieldDescriptor, value: string, cite: string, rows: PromptAnswer[], job: string | null = "US") {
  return responseToAssignments([f], { answers: [{ fieldId: "f1", value, values: null, origin: "answer", confidence: "high", answerId: cite }] }, null, { answers: rows, job });
}
const keptWith = (f: FieldDescriptor, value: string, cite: string, rows: PromptAnswer[], job: string | null = "US") => assigned(f, value, cite, rows, job).length > 0;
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

describe("every eligibility answer that fills is to check (rule 1)", () => {
  afterEach(() => clearSession());
  const use = (f: FieldDescriptor, value: string, rows: PromptAnswer[], cite = rows[0].id, job: string | null = "US") => assigned(f, value, cite, rows, job).map((a) => a.use);
  const S = (id: string, label: string, value: string, source: PromptAnswer["source"] = "saved"): PromptAnswer => ({ id, label, value, source });

  it("a stored answer for the very place asked, saved or learned", () => {
    for (const source of ["saved", "learned"] as const) {
      expect([source, use(field(AU), "Yes", [S("r", ROWS.AU, "Yes", source)])]).toEqual([source, ["check"]]);
      expect([source, use(field(S2), "No", [S("r", "Do you require visa sponsorship to work in the US?", "No", source)])]).toEqual([source, ["check"]]);
      expect([source, use(field("Sind Sie berechtigt, in den USA zu arbeiten?"), "Ja", [S("r", ROWS.AU, "Yes", source)])]).toEqual([source, ["check"]]);
    }
  });
  it("an option, free text, a tick box, a list of places", () => {
    expect(use(field(AU, { options: options("I am authorized to work in the US", "Other") }), "I am authorized to work in the US", [S("r", ROWS.AU, "Yes")])).toEqual(["check"]);
    expect(use(field(AU, { kind: "text", options: undefined }), "Yes", [S("r", ROWS.AU, "Yes")])).toEqual(["check"]);
    expect(use(field("United States", { kind: "checkbox", options: undefined, group: "Where are you authorized to work?" }), "true", [S("r", ROWS.AU, "Yes")])).toEqual(["check"]);
    expect(use(field("In which countries are you authorized to work?", { kind: "select", options: options("United States", "Canada", "Mexico") }), "United States", [S("r", ROWS.AU, "Yes")])).toEqual(["check"]);
  });
  it("a question that has no kind, answered by the very same stored question", () => {
    const q = "What is your current US visa status?";
    expect(use(field(q, { kind: "text", options: undefined }), "H-1B", [S("r", q, "H-1B")])).toEqual(["check"]);
  });
  it("the job's country, and a section that names the place", () => {
    expect(use(field("Are you legally authorized to work in the country where this role is based?"), "Yes", [S("r", ROWS.AU, "Yes")])).toEqual(["check"]);
    expect(use(field("Are you legally authorized to work?", { section: "United States" }), "Yes", [S("r", ROWS.AU, "Yes")], "r", null)).toEqual(["check"]);
  });
  it("a sweep of questions, rows, stored values and replies: nothing fills without a check", () => {
    const qs = [A, AU, F, FH, S2, "Are you authorized to work in the US without sponsorship?", "Êtes-vous autorisé à travailler aux États-Unis ?", "Will you require visa sponsorship?", "Are you legally authorized to work?"];
    const values = ["Yes", "No", "Yes (US citizen)", "No (US citizen)", "US citizen", "I am authorized to work in the US", "I do not require sponsorship"];
    const uses = new Set<string>();
    let filled = 0;
    for (const q of qs) for (const own of values) for (const row of Object.keys(ROWS) as Row[]) for (const source of ["saved", "learned"] as const) for (const v of SIDES) {
      for (const a of assigned(field(q), v, row, [S(row, ROWS[row], own, source)])) (uses.add(String(a.use)), filled++);
    }
    expect(filled).toBeGreaterThan(50);
    expect([...uses]).toEqual(["check"]);
  });
  it("eligibilityUse never says fill: a row for the place asked is to check, others as before", () => {
    expect(eligibilityUse({ source: "saved", question: ROWS.AU }, ["US"])).toBe("check");
    expect(eligibilityUse({ source: "learned", question: ROWS.AU }, ["US"])).toBe("check");
    expect([eligibilityUse({ source: "saved", question: ROWS.AUB }, ["US"]), eligibilityUse({ source: "learned", question: ROWS.AUB }, ["US"]), eligibilityUse({ source: "saved", question: ROWS.AU }, ["CA"])]).toEqual(["check", "blank", "blank"]);
  });
  it("guard: other fields keep their use; employer answers stay to check", () => {
    expect(use(field("Open to moving?"), "Yes", [S("move", "Open to moving?", "Yes")])).toEqual([undefined]);
    expect(use(field("Have you worked here before?"), "No", [S("w", "Have you worked here before?", "No")])).toEqual(["check"]);
  });

  it("a Fill lists an eligibility answer under Check these, with the stored answer it came from", async () => {
    const radios = (name: string, legend: string) =>
      `<fieldset><legend>${legend}</legend><label><input type="radio" name="${name}" value="y">Yes</label><label><input type="radio" name="${name}" value="n">No</label></fieldset>`;
    setBody(`<label for="h">Hobbies</label><input id="h">${radios("auth", AU)}${radios("spon", S2)}`);
    const llm = {
      async matchFields(req: { user: string }): Promise<MatchResponse> {
        const fields = JSON.parse(/<fields>\n([\s\S]*)\n<\/fields>/.exec(req.user)![1]) as Array<{ id: string; label: string }>;
        const say: Record<string, Partial<MatchResponse["answers"][number]>> = {
          Hobbies: { value: "Chess" },
          [AU]: { value: "Yes", origin: "answer", answerId: "a1" },
          [S2]: { value: "No", origin: "answer", answerId: "a2" },
        };
        return { answers: fields.map((f) => ({ fieldId: f.id, value: null, values: null, origin: "cv" as const, confidence: "high" as const, ...say[f.label] })) };
      },
    };
    const r = await fillPage(document, { profile: sampleProfile(), extras: [{ label: ROWS.AU, value: "Yes" }, { label: "Do you require visa sponsorship to work in the US?", value: "No" }], llm });
    expect([document.querySelector<HTMLInputElement>('input[name="auth"]:checked')?.value, document.querySelector<HTMLInputElement>('input[name="spon"]:checked')?.value]).toEqual(["y", "n"]);
    expect(r.items.map((i) => [i.label, i.status, i.reason, i.eligibility])).toEqual([
      [AU, "check", `From your answer "${ROWS.AU}": check it fits this job`, true],
      [S2, "check", 'From your answer "Do you require visa sponsorship to work in the US?": check it fits this job', true],
      ["Hobbies", "filled", undefined, undefined],
    ]);
    showPanel(document, r.items, { onFocus() {}, onUndo: () => true, onUndoAll: () => [] });
    const shadow = document.getElementById("application-filler-review")!.shadowRoot!;
    const group = (status: string) => [...shadow.querySelectorAll(`ul.${status} .label`)].map((e) => e.textContent);
    expect([shadow.querySelector("h3.check")?.textContent, group("check"), group("filled")]).toEqual(["Check these (2)", [AU, S2], ["Hobbies"]]);
  });
});

describe("a whole stored statement names its own places: another country leaves it blank (C1)", () => {
  it.each([
    "I am authorized to work in Canada", "I am legally authorized to work in the UK", "I have the right to work in the EU", "I have work authorization in Canada", "I can legally work in Germany", "I have a valid work permit for Canada",
    "Je suis autorisé à travailler au Canada", "Estoy autorizado para trabajar en Canadá", "I am authorized to work in Canada and the US", "I have the right to work in the UK", "I am authorized to work in Mexico",
  ])("authorization: %s", (own) => {
    for (const q of [AU, A]) expect([q, sidesFor(q, own, ["AU", "AUB"])]).toEqual([q, []]);
  });
  it.each(["I do not require sponsorship to work in Canada", "I do not need a visa to work in the UK", "I will not require sponsorship in Canada", "I do not require sponsorship in Germany", "I do not need sponsorship to work in the EU"])("sponsorship: %s", (own) => {
    for (const q of [S2, F]) expect([q, sidesFor(q, own, ["SP", "SPB"])]).toEqual([q, []]);
  });
  it("a question with no place and no job: a statement naming one can't be compared", () => {
    expect(sidesFor("Are you legally authorized to work?", "I am authorized to work in the US", ["AUB"], null)).toEqual([]);
  });
  it.each([
    [AU, "I am authorized to work in the US", ["AU Yes", "AUB Yes"]], [A, "I am authorized to work in the United States", ["AU Yes", "AUB Yes"]], [AU, "I have the right to work in the US", ["AU Yes", "AUB Yes"]],
    [S2, "I do not require sponsorship to work in the US", ["SP No", "SPB No"]], [F, "I do not require sponsorship", ["SP No", "SPB No"]], [AU, "I am authorized to work", ["AU Yes", "AUB Yes"]],
    ["Are you authorized to work in Canada?", "I am authorized to work in Canada", ["AUB Yes"]],
  ] as Array<[string, string, string[]]>)("guard, the question's own place or none: %s %s", (q, own, want) => {
    expect(sidesFor(q, own, want[0].startsWith("SP") ? ["SP", "SPB"] : q.includes("Canada") ? ["AUB"] : ["AU", "AUB"], q.includes("Canada") ? "CA" : "US")).toEqual(want);
  });
  it("guard: it fills as check", () => {
    expect(assigned(field(AU), "Yes", "AU", [{ id: "AU", label: ROWS.AU, value: "I am authorized to work in the US", source: "saved" }]).map((a) => a.use)).toEqual(["check"]);
  });
});

describe("a row's time and qualifiers count before its memory key: 'currently' never answers 'will' (C2)", () => {
  const row = (q: string, label: string, own: string, source: PromptAnswer["source"]) => keptWith(field(q), own, "R", [{ id: "R", label, value: own, source }]);
  it.each([
    ["Will you require visa sponsorship to work in the US?", "Do you currently require visa sponsorship to work in the US?", "No"],
    ["Will you require visa sponsorship to work in the US?", "Do you currently need visa sponsorship to work in the US?", "No"],
    ["Will you require visa sponsorship to work in the US?", "Do you now require visa sponsorship to work in the US?", "No"],
    ["Will you require visa sponsorship?", "Do you currently require visa sponsorship?", "No"],
    ["Do you require visa sponsorship?", "Do you currently require visa sponsorship?", "No"],
    ["Will you require sponsorship for employment visa status?", "Do you currently require sponsorship for employment visa status?", "No"],
    ["Do you currently require visa sponsorship?", "Will you require visa sponsorship?", "Yes"],
    ["Do you currently require visa sponsorship?", "Will you require visa sponsorship?", "No"],
    ["Do you require visa sponsorship to work in the US?", "Will you require visa sponsorship to work in the US?", "Yes"],
    ["Are you currently authorized to work in the US?", "Will you be authorized to work in the US?", "Yes"],
    ["Will you be authorized to work in the US?", "Are you currently authorized to work in the US?", "Yes"],
    ["Will you require visa sponsorship?", "Do you require visa sponsorship now?", "No"],
  ])("%s, row %s = %s: blank", (q, label, own) => {
    for (const source of ["saved", "learned"] as const) expect([source, row(q, label, own, source)]).toEqual([source, false]);
  });
  it("a question with no kind: the very same key, at another time, is another question", () => {
    const text = (label: string) => field(label, { kind: "text", options: undefined });
    const pair = (q: string, label: string) => assigned(text(q), "H-1B", "R", [{ id: "R", label, value: "H-1B", source: "saved" }]).map((a) => a.use);
    expect([pair("What US visa will you hold?", "What US visa do you currently hold?"), pair("Which US visa do you hold now?", "Which US visa will you hold?")]).toEqual([[], []]);
    // Guard: the very same question still answers itself.
    expect([pair("What US visa do you currently hold?", "What US visa do you currently hold?"), pair("Which US visa will you hold?", "Which US visa will you hold?")]).toEqual([["check"], ["check"]]);
  });
  it("a contracted 'won't' keeps its 'will': a row about later never answers one about now", () => {
    const row = (q: string, reply: string) => keptWith(field(q), reply, "R", [{ id: "R", label: "Won't you require visa sponsorship?", value: "No", source: "saved" }]);
    expect([row("Do you currently require visa sponsorship?", "Yes"), row("Will you require visa sponsorship?", "Yes")]).toEqual([false, true]);
  });
  it("sameEligibilityQuestion reads the time, not the key", () => {
    expect([
      sameEligibilityQuestion("Will you require visa sponsorship?", "Do you currently require visa sponsorship?"),
      sameEligibilityQuestion("Do you currently require visa sponsorship?", "Do you currently require visa sponsorship?"),
      sameEligibilityQuestion("Will you require visa sponsorship?", "Will you require visa sponsorship"),
    ]).toEqual([false, true, true]);
  });
  it.each([
    ["Will you require visa sponsorship to work in the US?", "Will you require visa sponsorship to work in the US?", "No"], ["Do you currently require visa sponsorship?", "Do you currently require visa sponsorship?", "No"],
    ["Will you require visa sponsorship?", "Will you need visa sponsorship?", "No"], ["Do you currently require visa sponsorship to work in the US?", "Do you presently require visa sponsorship to work in the US?", "No"],
    [S2, "Do you require visa sponsorship to work in the US?", "No"],
  ])("guard, the same time: %s, row %s = %s", (q, label, own) => {
    const sources = /\bUS\b/.test(label) ? (["saved", "learned"] as const) : (["saved"] as const);
    for (const source of sources) expect([source, row(q, label, own, source)]).toEqual([source, true]);
  });
});

describe("'will', 'would', 'shall' and the other languages' future are later in a row (I1)", () => {
  const row = (q: string, label: string, own: string, source: PromptAnswer["source"]) => keptWith(field(q), own, "R", [{ id: "R", label, value: own, source }]);
  it.each([
    ["Do you require visa sponsorship at this time to work in the US?", "Will you need visa sponsorship to work in the US?", "Yes"], ["Do you presently require visa sponsorship?", "Will you require visa sponsorship?", "Yes"],
    ["Do you require visa sponsorship at this time?", "Will you require visa sponsorship?", "Yes"], ["Do you currently require visa sponsorship?", "Would you require visa sponsorship?", "Yes"],
    ["Do you currently require visa sponsorship?", "Shall you require visa sponsorship?", "Yes"], ["Do you currently require visa sponsorship?", "Won't you require visa sponsorship?", "Yes"],
    ["Do you require visa sponsorship to work in the US?", "Will you require visa sponsorship to work in the US?", "No"],
    ["Êtes-vous actuellement autorisé à travailler aux États-Unis ?", "Serez-vous autorisé à travailler aux États-Unis ?", "Yes"],
    ["Benötigen Sie derzeit ein Visum für die USA?", "Werden Sie ein Visum für die USA benötigen?", "Yes"],
    ["¿Necesita actualmente patrocinio para trabajar en los Estados Unidos?", "¿Necesitará patrocinio para trabajar en los Estados Unidos?", "Yes"],
  ])("%s, row %s = %s: blank", (q, label, own) => {
    for (const source of ["saved", "learned"] as const) expect([source, row(q, label, own, source)]).toEqual([source, false]);
  });
  it.each([
    ["Will you require visa sponsorship to work in the US?", "Will you need visa sponsorship to work in the US?", "Yes"], ["Will you require visa sponsorship?", "Would you require visa sponsorship?", "No"],
    [F, "Will you at any time require visa sponsorship?", "No"], [F, FH, "No"], ["Will you require visa sponsorship?", ROWS.SPB, "No"], ["Do you presently require visa sponsorship?", ROWS.SPB, "No"],
  ])("guard: %s, row %s = %s", (q, label, own) => {
    expect(row(q, label, own, "saved")).toBe(true);
  });
});

describe("a question that joins two qualifiers with 'or' holds each only as part of the pair (I2)", () => {
  const Q = {
    SC: "Will you require sponsorship to start or continue working in the US?", BC: "Do you require sponsorship to begin or continue employment in the US?", SR: "Will you require visa sponsorship to start or to remain in the US?",
    OM: "Will you now or in the future require sponsorship to obtain or maintain work authorization in the US?", FP: "Are you authorized to work in the US on a full time or part time basis?", FT: "Are you authorized to work in the US full time or part time?",
  };
  it.each([
    [Q.SC, "No, I do not need sponsorship to start"], [Q.SC, "I do not require sponsorship to start working"], [Q.SC, "No, I will not require sponsorship to continue working in the US"], [Q.BC, "No, I do not require sponsorship to begin employment"],
    [Q.BC, "I do not require sponsorship to continue employment"], [Q.SR, "No, I will not require visa sponsorship to start"], [Q.SR, "No, I will not require visa sponsorship to remain in the US"],
    [Q.OM, "No, I will not require sponsorship to maintain work authorization"], [Q.OM, "No, I do not require sponsorship to obtain work authorization"],
  ])("sponsorship, %s: %s", (q, own) => {
    expect([own, sidesFor(q, own, ["SP", "SPB"]), choose(q, own, "radio", ["SP", "SPB"]), choose(q, own, "text", ["SP", "SPB"])]).toEqual([own, [], [], []]);
  });
  it.each([[Q.FP, "Yes, I am authorized to work part-time"], [Q.FP, "I am authorized to work in the US on a full-time basis"], [Q.FT, "Yes, I am authorized to work full time"], [Q.FT, "I am authorized to work in the US part time"]])("basis, %s: %s", (q, own) => {
    expect([own, sidesFor(q, own, ["AU", "AUB"]), choose(q, own, "radio", ["AU", "AUB"])]).toEqual([own, [], []]);
  });
  it.each([
    [Q.SC, "No, I do not need sponsorship to start or continue working", ["SP No", "SPB No"]], [Q.BC, "I do not require sponsorship to begin or continue employment", ["SP No", "SPB No"]], [Q.SC, "No, I do not require sponsorship", ["SP No", "SPB No"]],
    ["Will you require sponsorship to start working in the US?", "I do not require sponsorship to start working", ["SP No", "SPB No"]], ["Do you require sponsorship to begin employment in the US?", "No, I do not require sponsorship to begin employment", ["SP No", "SPB No"]],
    [Q.FT, "Yes, I am authorized to work full time or part time", ["AU Yes", "AUB Yes"]], ["Are you authorized to work full time in the US?", "Yes, I am authorized to work full time", ["AU Yes", "AUB Yes"]],
  ] as Array<[string, string, string[]]>)("guard, one purpose asked, or the answer names both: %s %s", (q, own, want) => {
    expect(sidesFor(q, own, want[0].startsWith("SP") ? ["SP", "SPB"] : ["AU", "AUB"])).toEqual(want);
  });
});

describe("'employer sponsorship' and 'company sponsorship' name the thing (I3)", () => {
  it.each([
    "No, I do not require employer sponsorship", "No, I don't need employer sponsorship", "I do not require employer sponsorship", "No, I will not require employer sponsorship", "No, I do not require company sponsorship", "I will not need company sponsorship",
  ])("%s", (own) => {
    for (const q of [F, FH, S2]) {
      expect([q, sidesFor(q, own, ["SP", "SPB"])]).toEqual([q, ["SP No", "SPB No"]]);
      expect([q, choose(q, own, "radio", ["SP", "SPB"])]).toEqual([q, ["SP No", "SPB No"]]);
    }
  });
  it.each(["No, I do not require sponsorship from this company", "No, I do not require sponsorship for our company", "No, I do not require sponsorship from this employer", "I do not require employer sponsorship for this role"])("guard, a company or role still narrows: %s", (own) => {
    for (const q of [F, S2]) expect([q, sidesFor(q, own, ["SP", "SPB"])]).toEqual([q, []]);
  });
});

describe("only what the question asks holds an answer's words (Minor 1)", () => {
  it.each([
    ["We do not sponsor visas for this role. Will you now or in the future require visa sponsorship?", "No, I do not require sponsorship for this role"],
    ["We do not sponsor visas for this role. Will you now or in the future require visa sponsorship?", "No, I will not require sponsorship for this role"],
    ["Will you now or in the future require visa sponsorship (e.g., H-1B transfer, OPT)?", "No, I will not require visa sponsorship to transfer"],
    ["Will you now or in the future require visa sponsorship (e.g., H-1B transfer, OPT)?", "No, I do not require sponsorship for a transfer"],
  ])("%s: %s", (q, own) => {
    expect([own, sidesFor(q, own, ["SP", "SPB"]), choose(q, own, "radio", ["SP", "SPB"])]).toEqual([own, [], []]);
  });
  it("guard: words the question asks still hold the answer's", () => {
    expect(sidesFor("We do not sponsor visas. Will you require sponsorship for this role?", "No, I do not require sponsorship for this role", ["SP", "SPB"])).toEqual(["SP No", "SPB No"]);
    expect(sidesFor("We do not sponsor visas for this role. Will you now or in the future require visa sponsorship?", "No, I do not require sponsorship", ["SP", "SPB"])).toEqual(["SP No", "SPB No"]);
  });
});

describe("two placeless rows of one kind that disagree leave it blank (Minor 2)", () => {
  const S = (id: string, label: string, value: string): PromptAnswer => ({ id, label, value, source: "saved" });
  it.each([
    [AU, [S("AUB", ROWS.AUB, "Yes"), S("AW", "Authorized to work", "No")], "AUB", "Yes"], [AU, [S("AUB", ROWS.AUB, "No"), S("AW", "Authorized to work", "Yes")], "AUB", "No"],
    [AU, [S("AUB", ROWS.AUB, "Yes"), S("AW", "Authorized to work", "See CV")], "AUB", "Yes"], [S2, [S("SPB", ROWS.SPB, "No"), S("SX", "Do you require visa sponsorship?", "Yes")], "SPB", "No"],
    // A row about now can't answer a question with no time (C2), but it still speaks against a placeless one (I2, as at 9d35685).
    [AU, [S("AUB", ROWS.AUB, "Yes"), S("L", "Are you currently authorized to work in the US?", "No")], "AUB", "Yes"],
    [S2, [S("SPB", ROWS.SPB, "No"), { ...S("L", "Do you currently require visa sponsorship to work in the US?", "Yes"), source: "learned" }], "SPB", "No"],
  ] as Array<[string, PromptAnswer[], string, string]>)("%s: blank", (q, rows, cite, reply) => {
    expect(keptWith(field(q), reply, cite, rows)).toBe(false);
  });
  it.each([
    [AU, [S("AUB", ROWS.AUB, "Yes"), S("AW", "Authorized to work", "Yes")], "AUB", "Yes"], [AU, [S("AUB", ROWS.AUB, "Yes"), S("SPB", ROWS.SPB, "Yes")], "AUB", "Yes"],
    [AU, [S("AUB", ROWS.AUB, "Yes"), S("CA", "Authorized to work in Canada", "No")], "AUB", "Yes"], [S2, [S("SPB", ROWS.SPB, "No"), S("SX", "Will you require visa sponsorship?", "No")], "SPB", "No"],
    // A learned row that names no place is never used (eligibilityUse), so it weighs nothing either.
    [AU, [S("AUB", ROWS.AUB, "Yes"), { ...S("AW", "Authorized to work", "No"), source: "learned" }], "AUB", "Yes"],
  ] as Array<[string, PromptAnswer[], string, string]>)("guard: %s", (q, rows, cite, reply) => {
    expect(keptWith(field(q), reply, cite, rows)).toBe(true);
  });
});

describe("combining marks NFKD doesn't split from a letter are unreadable (Minor 3)", () => {
  it.each(["Y̶e̶s̶", "Yes̶", "Ye̸s", "Yes⃠", "N̷o", "Yes (C̶a̶n̶a̶d̶a̶)", "q́"])("%s", (t) => expect(unreadable(t)).toBe(true));
  it.each(["Yes", "Êtes-vous autorisé", "Ñandú", "Yes (US)", "é", "Ça va", "naïve", "Sí"])("guard: %s", (t) => expect(unreadable(t)).toBe(false));
  it("as an option and stored", () => {
    for (const kind of ["radio", "text"] as const) expect([kind, choose(AU, "Y̶e̶s̶", kind, ["AU", "AUB"])]).toEqual([kind, []]);
    expect([sidesFor(AU, "Y̶e̶s̶", ["AU", "AUB"]), sidesFor(S2, "N̶o̶", ["SP", "SPB"])]).toEqual([[], []]);
  });
});
