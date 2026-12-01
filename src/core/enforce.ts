/**
 * Which stored answer may stand behind a reply. Decided here, not in the prompt: a wrong answer about the right to work
 * or a past at the employer costs the application, a blank costs the candidate a few seconds.
 */
import type { PromptAnswer } from "./answers.ts";
import { eligibilityUse, fieldClass, fieldQuestion, questionPlaces } from "./eligibility.ts";
import { claimOf, contradicts, eligibilityKind, negation, sameEligibilityQuestion, sameQuestion, storedClaim, type EligibilityKind, type Side } from "./eligibilityKind.ts";
import { samePlaces, sameStatus, statusOf, statusProves } from "./eligibilityStatus.ts";
import type { FieldDescriptor } from "./fields.ts";
import { truthy } from "./fill.ts";
import { matchChoice, norm, sameText, unreadable, yesNo } from "./match.ts";
import { codeOf, maskNames, placesIn, VISA_PLACES } from "./places.ts";
import type { Assignment } from "./ruleMatcher.ts";

export interface StoredContext {
  /** The stored answers the model was given. */
  answers: PromptAnswer[];
  /** The country of the job, when the page states one (`jobPlace`). */
  job: string | null;
}

const CHOICE = new Set<FieldDescriptor["kind"]>(["select", "radio", "combobox", "checkbox", "checkboxGroup"]);

/** What a reply would show on the form: the options' labels, or the text itself. A reply may give an option's value. */
function chosen(f: FieldDescriptor, value: Assignment["value"]): string[] {
  return [value].flat().map((v) => {
    const hit = f.options ? matchChoice(f.options, String(v)) : "none";
    return typeof hit === "string" ? String(v) : hit.option.label;
  });
}

/** True when a reply says Yes or No: a chosen option that is or starts with one, or a tick box. */
function saysYesNo(f: FieldDescriptor, value: Assignment["value"]): boolean {
  return f.kind === "checkbox" || chosen(f, value).some((v) => yesNo(v));
}

/**
 * What a reply claims about the question its field asks; a tick box is ticked or not, as the filler reads it. `role`: the
 * job's country is the question's place, so "the country where this role is based" in a reply names it.
 */
function claims(f: FieldDescriptor, value: Assignment["value"], sign: 1 | -1, stored: string, proven: string[], role: boolean): Array<Side | "unclear"> {
  const question = fieldQuestion(f);
  const kind = fieldClass(f) === "employer" ? "employer" : eligibilityKind(question);
  const yes: Side = sign === 1 ? "yes" : "no";
  const no: Side = sign === 1 ? "no" : "yes";
  const readable = kind !== null && kind !== "employer";
  /** What one option or text says; a place chosen for "Where are you authorized to work?" claims that they are. */
  const claim = (v: string) => {
    if (unreadable(v)) return "unclear";
    if (!readable) return claimOf(v, kind, sign, question) ?? (optionPlaces(f, v).length ? yes : null);
    return barePlace(f, v) ? yes : NOT_APPLICABLE.test(norm(v)) ? "unclear" : claimOf(v, kind, sign, question, role);
  };
  if (f.kind === "checkbox") {
    const ticked = truthy(value);
    if (question !== f.label) {
      // One of several boxes under a question: its label is the answer. Unticked, a Yes or No box says nothing worth a row.
      const label = barePlace(f, f.label) ? null : claim(f.label);
      if ((readable || !ticked) && (label === "unclear" || (!ticked && yesNo(f.label)))) return ["unclear"];
      if (ticked && label) return [label];
    }
    return [ticked ? yes : no];
  }
  return chosen(f, value).flatMap((v) => (proven.includes(v) || (sameText(v, stored) && sign === 1) || (readable && outsideThePlaces(f, value, kind)) ? [] : (claim(v) ?? [])));
}

/** "Does not apply", in any supported language; "No aplica" is no No. */
const NOT_APPLICABLE =
  /^(?:n ?a|not applicable|does not apply|non applicable|sans objet|nicht zutreffend|trifft nicht zu|entfallt|no (?:aplica(?:ble)?|procede)|non (?:applicabile|si applica)|niet van toepassing|n ?v ?t|nao (?:se )?aplica(?:vel)?)$/;

/** The place an option is, with nothing else said but "in (the)"; a nationality is a status, a visa is no place. */
function barePlace(f: FieldDescriptor, label: string): string | null {
  const name = label.trim().replace(/^in\s+(?:the\s+)?(?=\S)/i, "").replace(/^the\s+(?=\S)/i, "");
  const places = optionPlaces(f, name);
  if (places.length !== 1 || unreadable(label) || yesNo(label) || statusOf(name) || VISA_PLACES.some((v) => v.re.test(name))) return null;
  const capitalised = name.replace(/(?<![\p{L}\p{N}])\p{Ll}/gu, (c) => c.toUpperCase());
  const whole = codeOf(name) !== null && /^\s*[A-Za-z]{2,3}\s*$/.test(name);
  return whole || [name, capitalised].some((n) => /^plc(?: (?:of )?plc)*$/.test(norm(maskNames(`${n} x`)).replace(/ x$/, ""))) ? places[0] : null;
}

/** "NA" or "N/A", chosen alone in a list where every other option is a place, asked where the candidate may work. */
function outsideThePlaces(f: FieldDescriptor, value: Assignment["value"], kind: EligibilityKind): boolean {
  const na = (label: string) => /^\s*n\/?a\s*$/i.test(label) && !optionPlaces(f, label).length;
  const others = (f.options ?? []).map((o) => o.label).filter((l) => l.trim() && !na(l));
  return CHOICE.has(f.kind) && kind === "authorization" && [value].flat().length === 1 && chosen(f, value).every(na) && others.length > 1 && others.every((l) => /^(?!in |the )/i.test(l) && barePlace(f, l));
}

/**
 * The statuses a reply chooses, each proven by the same one in the stored answer; null when one isn't. One bare word
 * typed into a text field is enough where the candidate is authorized in the very place asked about.
 */
function statusProof(f: FieldDescriptor, value: Assignment["value"], cited: PromptAnswer, kind: EligibilityKind | null, own: Side | "unclear" | null, signs: [1 | -1, 1 | -1], places: string[]): string[] | null {
  const question = fieldQuestion(f);
  const box = f.kind === "checkbox";
  const may: Side = kind === "sponsorship" ? "no" : "yes";
  const named = (box ? (question === f.label ? [] : [f.label]) : chosen(f, value)).filter((v) => statusOf(v));
  for (const v of named) {
    const status = statusOf(v)!;
    const sides = kind === null ? status.lead === null || status.lead === yesNo(cited.value) : own === may && (status.lead === null || status.lead === may);
    const same = sameStatus(status, cited, places) || (kind === null && sameText(v, cited.value));
    const word = f.kind === "text" && !f.options && norm(v) === "citizen" && kind !== null && samePlaces(placesIn(cited.label), places);
    if (signs.some((s) => s !== 1) || (box && !truthy(value)) || !sides || !(same || word)) return null;
  }
  return named;
}

interface RowRead {
  kind: EligibilityKind | "employer" | null;
  sign: 1 | -1;
  storedSign: 1 | -1;
  /** What the row says about the question, in its plain terms. */
  own: Side | "unclear" | null;
}

/** What a stored row says about the field's question; null when either is negated in a way that can't be read. */
function readRow(f: FieldDescriptor, row: PromptAnswer, told: "eligibility" | "employer", places: string[]): RowRead | null {
  const question = fieldQuestion(f);
  const kind = told === "employer" ? "employer" : eligibilityKind(row.label);
  // The very same question needs no reading: what was answered to it then is the answer now.
  const same = told === "eligibility" && kind === null && sameQuestion(question, row.label);
  const sign = same ? 1 : negation(question);
  const storedSign = same ? 1 : negation(row.label);
  if (sign === 0 || storedSign === 0) return null;
  // A row whose label names no place is about the question's.
  const rowPlaces = placesIn(row.label);
  let own = storedClaim(row.value, kind, storedSign, rowPlaces.length ? rowPlaces : places, row.label, question);
  if (told === "eligibility" && kind && kind !== "employer") {
    // Only a place: the candidate may work there, and nothing is said about another.
    const there = barePlace(f, row.value);
    if (there) own = storedSign === 1 && places.length && places.every((p) => p === there) ? "yes" : "unclear";
    const holds = storedSign === 1 ? statusProves(row.value, row.label, places) : null;
    if (holds !== null) own = !holds || sign !== 1 ? "unclear" : kind === "sponsorship" ? "no" : "yes";
  }
  return { kind, sign, storedSign, own };
}

/** False when the reply may claim something else than the stored answer. In doubt between two sides, it does. */
function agrees(f: FieldDescriptor, value: Assignment["value"], cited: PromptAnswer, told: "eligibility" | "employer", places: string[], role: boolean): boolean {
  const read = readRow(f, cited, told, places);
  if (!read) return false;
  const { kind, sign, storedSign, own } = read;
  let proven: string[] = [];
  if (told === "eligibility" && kind !== "employer") {
    // A status chosen: proven by the same one, or blank.
    const statuses = statusProof(f, value, cited, kind, own, [sign, storedSign], places);
    if (!statuses) return false;
    if (f.kind === "checkbox" && statuses.length) return true;
    proven = statuses;
  }
  const said = claims(f, value, sign, storedSign === sign ? cited.value : "", proven, role);
  // A stored answer that can't be read is only good for itself.
  if (told === "eligibility" && own === "unclear" && !(sign === storedSign && chosen(f, value).every((v) => sameText(v, cited.value)))) return false;
  if (!said.length) return true;
  if (said.includes("unclear") || own === "unclear") return false;
  return own === null ? sign === storedSign : said.every((s) => s === own);
}

/** Options in capitals that are codes: "NA" is Namibia only among them, else "not applicable". */
const inCodeList = (f: FieldDescriptor) => (f.options ?? []).filter((o) => /^[A-Z]{2,3}$/.test(o.label.trim())).length >= 5;

/** Places a chosen option names, also in lower case or as a code ("DE"; "NO" is a No). */
function optionPlaces(f: FieldDescriptor, label: string): string[] {
  if (/^\s*n\/?a\s*$/i.test(label) && !inCodeList(f)) return [];
  const code = yesNo(label) || /^\s*[a-z]{2}\s*$/.test(label) ? null : codeOf(label);
  if (code) return [code];
  const capitalised = label.replace(/(?<![\p{L}\p{N}])\p{Ll}/gu, (c) => c.toUpperCase());
  return [...new Set([...placesIn(label), ...placesIn(capitalised)])];
}

/**
 * A row that could answer the question itself (one for its very places, or another placeless one from Settings) and can't be
 * read or says the other side stands against a placeless row the reply cites ("Authorized to work in the US: No" against
 * "Legally authorized to work: Yes"; "Authorized to work: No" against it too).
 */
function overruled(f: FieldDescriptor, cited: PromptAnswer, answers: PromptAnswer[], places: string[]): boolean {
  if (placesIn(cited.label).length) return false;
  const question = fieldQuestion(f);
  const own = readRow(f, cited, "eligibility", places)?.own;
  return answers.some((row) => {
    if (row.id === cited.id || fieldClass({ label: row.label }) !== "eligibility" || eligibilityUse({ source: row.source, question: row.label }, places) === "blank" || !objects(question, row.label)) return false;
    const read = readRow(f, row, "eligibility", places);
    return !read || read.own !== own;
  });
}

/**
 * A row that may speak against a reply to this question: one that would answer it, and one its memory key makes the same
 * question ("Are you currently authorized ...?" beside "Are you authorized ...?"), which can't answer it but still disagrees.
 */
const objects = (question: string, row: string) => sameEligibilityQuestion(question, row) || (eligibilityKind(question) === eligibilityKind(row) && sameQuestion(question, row));

/** Two texts that each name places, and not the same. */
const differ = (a: string[], b: string[]) => a.length > 0 && b.length > 0 && !samePlaces(a, b);

/**
 * The answer and use to record on an assignment made from a reply, or null when the reply must be dropped.
 * - Eligibility: only from a stored answer to the same kind of question that the place table allows, and never with
 *   an option about another place than the question's (and so the stored answer's).
 * - Employer: only from an employer answer in Settings, and always to check.
 * - Anything else: never from one of those answers, whatever its own wording; a Yes or No said to come from the
 *   candidate's answers must name the one.
 */
export function permit(f: FieldDescriptor, a: Assignment, answerId: string | null | undefined, ctx: StoredContext): Pick<Assignment, "answerId" | "use"> | null {
  const cited = answerId ? ctx.answers.find((x) => x.id === answerId) : undefined;
  const asked = fieldClass(f);
  const told = cited && fieldClass({ label: cited.label });

  if (asked === "eligibility" || asked === "employer") {
    const asks = { ...f, label: f.label || f.placeholder, section: f.group || f.section };
    const places = questionPlaces(asks, ctx.job);
    // "German citizen" among the options doesn't make it a question about Germany, nor does a statement where the job is
    // elsewhere: where that would matter, blank.
    const without = (out: (label: string) => boolean) => questionPlaces({ ...asks, options: f.options?.filter((o) => !out(o.label)) }, ctx.job);
    if (asked === "eligibility" && (places.join() !== without((l) => statusOf(l) !== null).join() || differ(places, without((l) => !barePlace(f, l))))) return null;
    // The job's own country, and the question's: a reply on this page that names the role's country names it.
    const role = ctx.job !== null && samePlaces([ctx.job], places);
    if (!cited || told !== asked || !agrees(f, a.value, cited, told, places, role)) return null;
    if (asked === "employer") return cited.source === "saved" ? { answerId: cited.id, use: "check" } : null;
    if (!sameEligibilityQuestion(fieldQuestion(f), cited.label) || overruled(f, cited, ctx.answers, places)) return null;
    // Every eligibility answer is to check, whichever places the stored one names; "blank" when they aren't the question's.
    const use = eligibilityUse({ source: cited.source, question: cited.label }, places);
    if (eligibilityKind(fieldQuestion(f)) && [f.section, f.group].some((s) => s && s !== fieldQuestion(f) && (contradicts(s, fieldQuestion(f)) || differ(placesIn(s), placesIn(fieldQuestion(f)))))) return null;
    if (use === "blank" || chosen(f, a.value).some((v) => optionPlaces(f, v).some((p) => !places.includes(p)))) return null;
    return { answerId: cited.id, use: "check" };
  }

  if (told === "eligibility" || told === "employer") return null;
  if (!cited && a.origin === "answer" && CHOICE.has(f.kind) && saysYesNo(f, a.value)) return null;
  return cited ? { answerId: cited.id } : {};
}
