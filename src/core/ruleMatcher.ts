import { fieldClass } from "./eligibility.ts";
import type { FieldDescriptor } from "./fields.ts";
import { displayName, type Profile } from "./profile.ts";

export type AssignmentValue = string | string[] | boolean;

/** Where a value came from: the CV/profile, one of the user's own answers, or Claude's judgment. */
export type Origin = "cv" | "answer" | "inferred";

export interface Assignment {
  fieldId: string;
  value: AssignmentValue;
  source: "rule" | "llm";
  origin?: Origin;
  confidence?: "high" | "low";
  /** Multi-select dropdowns: `value` lists every choice to pick, not alternative search terms. */
  all?: boolean;
  /** The stored answer the value comes from (`PromptAnswer.id`). */
  answerId?: string;
  /** Eligibility and employer questions: what the stored answer may do; "check" when it may be about another place or employer. */
  use?: "fill" | "check";
}

type Getter = (p: Profile) => string | null | undefined;

interface Rule {
  /** Matched against the normalized label/name/placeholder/autocomplete haystack. */
  test: RegExp;
  /** Haystack patterns that veto the rule ("company name" is not a person's name). */
  not?: RegExp;
  kinds?: FieldDescriptor["kind"][];
  get: Getter;
}

const TEXTY: FieldDescriptor["kind"][] = ["text", "email", "tel", "url"];

const currentJob = (p: Profile) => p.experience.find((e) => e.current) ?? null;

/**
 * Fields about someone or something other than the candidate ("Name of referrer", "Reference
 * email", "Emergency contact phone"): the candidate's own details never go there.
 */
export const OTHER_PARTY = /\b(referr\w*|referee|references?|referred|emergency|next of kin|recruiter|supervisor|manager|guardian|parent|spouse|contact person|college|institution|school|universit\w*)\b/;

const RULES: Rule[] = [
  { test: /\b(first|given) ?name\b|\bfname\b|given-name/, not: /prefer/, kinds: TEXTY, get: (p) => p.firstName },
  { test: /\b(last|family|sur) ?name\b|\bsurname\b|\blname\b|family-name/, kinds: TEXTY, get: (p) => p.lastName },
  { test: /\bmiddle ?name\b|additional-name/, kinds: TEXTY, get: (p) => p.middleName },
  {
    test: /^(full |legal |your )?name$|\bfull ?name\b|^name\b/,
    not: /compan|employer|school|university|first|last|middle|prefer|nick|reference|manager|user ?name|file|pronunc|phonetic|spell/,
    kinds: TEXTY,
    get: displayName,
  },
  { test: /e-?mail/, not: /confirm|referr?al|manager/, kinds: ["text", "email"], get: (p) => p.email },
  {
    test: /\b(phone|mobile|cell|telephone)\b|\btel\b/,
    not: /type|country code|extension|device/,
    kinds: ["text", "tel"],
    get: (p) => p.phone,
  },
  { test: /linked ?in/, kinds: ["text", "url"], get: (p) => p.links.linkedin },
  { test: /git ?hub/, kinds: ["text", "url"], get: (p) => p.links.github },
  {
    test: /portfolio|personal (web)?site|^website$|\bwebsite\b/,
    not: /linked|git ?hub|other/,
    kinds: ["text", "url"],
    get: (p) => p.links.portfolio,
  },
  { test: /\bcity\b|\btown\b|address-level2/, kinds: ["text"], get: (p) => p.location.city },
  { test: /\b(zip|postal|post) ?code\b|postal-code/, kinds: ["text"], get: (p) => p.location.postalCode },
  { test: /current (company|employer)/, kinds: ["text"], get: (p) => currentJob(p)?.company },
  { test: /current (job )?title|current (role|position)/, kinds: ["text"], get: (p) => currentJob(p)?.title },
];

const AUTOCOMPLETE: Record<string, Getter> = {
  "given-name": (p) => p.firstName,
  "family-name": (p) => p.lastName,
  "additional-name": (p) => p.middleName,
  name: displayName,
  email: (p) => p.email,
  tel: (p) => p.phone,
  "address-level2": (p) => p.location.city,
  "postal-code": (p) => p.location.postalCode,
  "street-address": (p) => p.location.addressLine,
  "address-line1": (p) => p.location.addressLine,
  "organization": (p) => currentJob(p)?.company,
  "organization-title": (p) => currentJob(p)?.title,
};

/** Statements the candidate signs: consent, privacy, terms, certification, arbitration. */
const LEGAL = /\b(consent\w*|i (have read and )?agree|agree to|accept the|terms (and|&) conditions|terms of (use|service)|privacy (policy|notice|statement)|data (protection|processing)|gdpr|certify|certification that|attest\w*|acknowledg\w*|arbitration|true,? (accurate|correct) and complete|true and complete)\b/i;

/**
 * A tick box or choice that records the candidate's agreement to something. These are never
 * filled for them (not even from saved answers): they read it and decide on the page.
 */
export function isLegalStatement(f: FieldDescriptor): boolean {
  if (!["checkbox", "checkboxGroup", "radio", "select", "combobox"].includes(f.kind)) return false;
  // Dropdowns only by their question (Greenhouse asks "I certify that…" as a Yes/No dropdown).
  if (f.kind === "select" || f.kind === "combobox") return LEGAL.test(f.label);
  return LEGAL.test([f.label, ...(f.options ?? []).map((o) => o.label)].join(" | "));
}

export function haystack(f: FieldDescriptor): string {
  return [f.label, f.name, f.placeholder]
    .join(" | ")
    .toLowerCase()
    .replace(/[_\-[\]]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Deterministic, high-confidence matches. Anything not matched here goes to the LLM.
 * Fields that already hold a value are left alone.
 */
export function matchByRules(fields: FieldDescriptor[], profile: Profile): Assignment[] {
  const out: Assignment[] = [];
  for (const f of fields) {
    if (f.currentValue) continue;
    const cls = fieldClass(f);
    if (cls === "eligibility" || cls === "employer") continue; // only a stored answer may fill these
    const ac = f.autocomplete.toLowerCase().split(/\s+/).pop() ?? "";
    let value: string | null | undefined;
    if (ac && AUTOCOMPLETE[ac]) value = AUTOCOMPLETE[ac](profile);
    const hay = haystack(f);
    if (OTHER_PARTY.test(hay)) continue;
    if (!value) {
      const label = f.label.toLowerCase().trim();
      for (const r of RULES) {
        if (r.kinds && !r.kinds.includes(f.kind)) continue;
        if (!(r.test.test(label) || r.test.test(hay))) continue;
        if (r.not && r.not.test(hay)) continue;
        value = r.get(profile);
        break;
      }
    }
    if (!value && f.kind === "email") value = profile.email;
    if (!value && f.kind === "tel") value = profile.phone;
    if (value) out.push({ fieldId: f.id, value, source: "rule", origin: "cv", confidence: "high" });
  }
  return out;
}
