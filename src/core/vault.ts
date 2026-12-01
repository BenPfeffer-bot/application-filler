/**
 * Saved details the field list offers (several addresses, emails, phones and name variants,
 * plus past answers), what kind of detail a field asks for, and which fields form one address
 * or name block. Pure logic: the background picks entries, the page picks fields.
 */
import { isEeoQuestion, normalizeQuestion, usableAnswers, type Answer } from "./answers.ts";
import { isOpenQuestion } from "./drafts.ts";
import { answerKey, eligibilityUse, questionClass, questionPlaces } from "./eligibility.ts";
import { eligibilityKind, negation, sameQuestion } from "./eligibilityKind.ts";
import { FIELD_ATTR, findElements, type FieldDescriptor } from "./fields.ts";
import { norm } from "./fill.ts";
import { displayName, type Profile } from "./profile.ts";
import { haystack, isLegalStatement, matchByRules, OTHER_PARTY } from "./ruleMatcher.ts";

export interface SavedAddress {
  id: string;
  /** The candidate's own name for it ("London flat"). */
  label: string;
  line1: string;
  line2: string;
  postalCode: string;
  city: string;
  region: string;
  country: string;
}
export interface SavedValue {
  id: string;
  value: string;
}
export interface SavedName {
  id: string;
  first: string;
  middle: string;
  last: string;
}
export interface Vault {
  addresses: SavedAddress[];
  emails: SavedValue[];
  phones: SavedValue[];
  names: SavedName[];
}
export const EMPTY_VAULT: Vault = { addresses: [], emails: [], phones: [], names: [] };

export type AddressPart = "line1" | "line2" | "postalCode" | "city" | "region" | "country";
export type NamePart = "first" | "middle" | "last" | "full";
export type FieldCategory =
  | { category: "address"; part: AddressPart }
  | { category: "name"; part: NamePart }
  | { category: "email" }
  | { category: "phone" }
  | { category: "other" };

export interface Entry {
  id: string;
  title: string;
  subtitle: string;
  origin: "cv" | "saved" | "answer";
  /** One value per block part ("line1", "city", "first"…), or `value` for a single field. */
  values: Record<string, string>;
}
export type EntryList = { category: "address" | "name" | "email" | "phone" | "other"; entries: Entry[] } | { category: "draft"; entries: [] };

const TEXTY = new Set<FieldDescriptor["kind"]>(["text", "email", "tel", "url"]);
const PLACE = new Set<FieldDescriptor["kind"]>(["text", "select", "combobox"]);

const NOT_ADDRESS = /e-?mail|web|url|\bip\b|mac address|wallet/;
const COUNTRY_NOT = /code|phone|dial|citizen|nationalit|authori|work in|working in|apply|applying|role|position|job|birth|passport|visa|permit/;
const ADDRESS: Array<[AddressPart, RegExp]> = [
  ["line2", /address ?(line)? ?2|\bapartment\b|\bsuite\b|\bapt\b|compl[eé]ment d.?adresse|address-line2/],
  ["line1", /address ?(line)? ?1|\bstreet\b|^address$|^address\b|^adresse|stra(ss|ß)e|direcci[oó]n|street-address|address-line1|^home address|^postal address/],
  ["postalCode", /\b(zip|postal|post) ?code\b|\bpostcode\b|code postal|\bplz\b|postleitzahl|c[oó]digo postal|\bzip\b|postal-code/],
  ["city", /\bcity\b|\btown\b|\bville\b|\bstadt\b|\bciudad\b|\bcitt[aà]\b|address-level2/],
  ["region", /\bstate\b|province|\bregion\b|\bcounty\b|d[eé]partement|bundesland|address-level1/],
];
const NAME: Array<[NamePart, RegExp, RegExp?]> = [
  ["first", /\b(first|given) ?names?\b|\bfname\b|given-name|pr[eé]nom|vorname/, /prefer/],
  ["middle", /\bmiddle ?name\b|additional-name/],
  ["last", /\b(last|family|sur) ?name\b|\bsurname\b|\blname\b|family-name|^nom( de famille)?$|nachname/],
  ["full", /^(full |legal |your )?name$|\bfull ?name\b|^name\b|nom complet/, /compan|employer|school|universit|prefer|nick|reference|manager|user ?name|file|pronunc|phonetic|spell/],
];

/** What a field asks for, from its label, name, placeholder and autocomplete hint. */
export function fieldCategory(f: FieldDescriptor): FieldCategory {
  const hay = haystack(f);
  const label = f.label.toLowerCase().trim();
  if (OTHER_PARTY.test(hay) || isLegalStatement(f)) return { category: "other" };
  const ac = f.autocomplete.toLowerCase().split(/\s+/).pop() ?? "";
  const byAc: Record<string, FieldCategory> = {
    "given-name": { category: "name", part: "first" },
    "family-name": { category: "name", part: "last" },
    "additional-name": { category: "name", part: "middle" },
    name: { category: "name", part: "full" },
    email: { category: "email" },
    tel: { category: "phone" },
    "street-address": { category: "address", part: "line1" },
    "address-line1": { category: "address", part: "line1" },
    "address-line2": { category: "address", part: "line2" },
    "postal-code": { category: "address", part: "postalCode" },
    "address-level2": { category: "address", part: "city" },
    "address-level1": { category: "address", part: "region" },
    "country-name": { category: "address", part: "country" },
    country: { category: "address", part: "country" },
  };
  if (byAc[ac]) return byAc[ac];

  if (TEXTY.has(f.kind))
    for (const [part, test, not] of NAME) if ((test.test(label) || test.test(hay)) && !(not && not.test(hay))) return { category: "name", part };
  if (f.kind === "email" || (TEXTY.has(f.kind) && /e-?mail|courriel/.test(hay))) return { category: "email" };
  if (f.kind === "tel" || (TEXTY.has(f.kind) && /\b(phone|mobile|cell|telephone|t[eé]l[eé]phone|handy)\b|\btel\b/.test(hay) && !/type|code|extension|device/.test(hay)))
    return /type|code|extension|device/.test(hay) ? { category: "other" } : { category: "phone" };
  if (!PLACE.has(f.kind) || NOT_ADDRESS.test(hay)) return { category: "other" };
  if (/\bcountry\b|\bpays\b|\bland\b|\bpa[ií]s\b|country-name/.test(hay) && !COUNTRY_NOT.test(hay)) return { category: "address", part: "country" };
  if (f.kind !== "text" && !/\bstate\b|province|\bregion\b|\bcounty\b|d[eé]partement|bundesland/.test(hay)) return { category: "other" };
  for (const [part, test] of ADDRESS) if (test.test(label) || test.test(hay)) return { category: "address", part };
  return { category: "other" };
}

const s = (v: string | null | undefined) => (v ?? "").trim();
const join = (...xs: string[]) => xs.filter(Boolean).join(" ");

function addressEntry(id: string, origin: Entry["origin"], a: Omit<SavedAddress, "id" | "label">, label = ""): Entry | null {
  const values = { line1: s(a.line1), line2: s(a.line2), postalCode: s(a.postalCode), city: s(a.city), region: s(a.region), country: s(a.country) };
  if (!values.line1 && !values.city && !values.postalCode) return null;
  const place = [join(values.postalCode, values.city), values.country].filter(Boolean).join(", ");
  return { id, origin, title: values.line1 || label || place, subtitle: [label && values.line1 ? label : "", values.line2, place].filter(Boolean).join(" · "), values };
}

function nameEntry(id: string, origin: Entry["origin"], first: string, middle: string, last: string, full?: string): Entry | null {
  const f = full || join(first, middle, last);
  if (!f) return null;
  return { id, origin, title: f, subtitle: origin === "cv" ? "From your CV" : "Saved name", values: { first, middle, last, full: f } };
}

const single = (id: string, origin: Entry["origin"], value: string, subtitle: string): Entry => ({ id, origin, title: value, subtitle, values: { value } });

/** Entries with the same values once only, first kept (the CV's comes first). */
function unique(entries: Array<Entry | null>): Entry[] {
  const seen = new Set<string>();
  return entries.filter((e): e is Entry => {
    if (!e) return false;
    const k = JSON.stringify(Object.values(e.values).map(norm));
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Share of the question's words two normalized questions have in common (Jaccard). */
function similarity(a: string, b: string): number {
  const A = new Set(a.split(" ").filter(Boolean));
  const B = new Set(b.split(" ").filter(Boolean));
  if (!A.size || !B.size) return 0;
  const both = [...A].filter((w) => B.has(w)).length;
  return both / (A.size + B.size - both);
}

/** The option an answer names exactly (label or value), or null: a choice is never guessed. */
function exactOption(f: FieldDescriptor, answer: string) {
  const v = norm(answer);
  return (f.options ?? []).find((o) => (o.value !== "" || o.label !== "") && (norm(o.label) === v || norm(o.value) === v)) ?? null;
}

const CHOICE = new Set<FieldDescriptor["kind"]>(["select", "radio", "combobox", "checkbox"]);

/**
 * Whether a past answer reads the same way for this question, as the Fill reads it (enforce.ts): the very same
 * question, or both asked the same way round ("Will you NOT require…" is the opposite question; a negation that
 * can't be read is no match). An eligibility question must also be read as the same kind as the stored one.
 */
function readsAlike(question: string, stored: string, eligibility: boolean): boolean {
  if (sameQuestion(question, stored)) return true;
  const sign = negation(question);
  if (sign === 0 || sign !== negation(stored)) return false;
  if (!eligibility) return true;
  const kind = eligibilityKind(question);
  return kind !== null && kind === eligibilityKind(stored);
}

/** Everything the list can offer for one field, CV first. Never anything for legal statements or files. */
export function entriesFor(f: FieldDescriptor, profile: Profile, vault: Vault, answers: Answer[]): EntryList {
  if (f.kind === "file" || isLegalStatement(f)) return { category: "other", entries: [] };
  if (isOpenQuestion(f)) return { category: "draft", entries: [] };
  const question = f.label || f.placeholder;
  const cls = questionClass(question);
  const eligibility = cls === "eligibility";
  // The right to work somewhere, or a past at this employer, is never read off the CV or an address: only answers count.
  const answersOnly = eligibility || cls === "employer";
  const c: FieldCategory = answersOnly ? { category: "other" } : fieldCategory(f);
  const p = profile;
  switch (c.category) {
    case "address": {
      const l = p.location;
      return {
        category: "address",
        entries: unique([
          addressEntry("cv", "cv", { line1: s(l.addressLine), line2: "", postalCode: s(l.postalCode), city: s(l.city), region: s(l.region), country: s(l.country) }),
          ...vault.addresses.map((a) => addressEntry(a.id, "saved", a, a.label)),
        ]),
      };
    }
    case "name":
      return {
        category: "name",
        entries: unique([
          nameEntry("cv", "cv", s(p.firstName), s(p.middleName), s(p.lastName), s(displayName(p))),
          ...vault.names.map((n) => nameEntry(n.id, "saved", s(n.first), s(n.middle), s(n.last))),
        ]),
      };
    case "email":
      return { category: "email", entries: unique([p.email ? single("cv", "cv", p.email, "From your CV") : null, ...vault.emails.map((e) => single(e.id, "saved", e.value, "Saved email"))]) };
    case "phone":
      return { category: "phone", entries: unique([p.phone ? single("cv", "cv", p.phone, "From your CV") : null, ...vault.phones.map((e) => single(e.id, "saved", e.value, "Saved phone"))]) };
  }

  // Anything else: what the CV says (links, current employer…), then past answers to similar questions.
  const out: Array<Entry | null> = [];
  const ruled = answersOnly ? undefined : matchByRules([{ ...f, currentValue: "" }], p)[0];
  if (ruled && typeof ruled.value === "string") out.push(single("cv", "cv", ruled.value, "From your CV"));
  const key = question ? answerKey(question) : "";
  if (key) {
    const words = normalizeQuestion(question); // without the place, which an answer from Settings need not name
    const eeo = isEeoQuestion(question);
    const places = eligibility ? questionPlaces({ ...f, label: question }) : [];
    const scored = usableAnswers(answers)
      .filter((a) => a.answer.trim() && (!eeo || a.source === "saved") && (!eligibility || eligibilityUse(a, places) !== "blank") && readsAlike(question, a.question, eligibility))
      .map((a) => ({ a, score: a.key === key ? 2 : Math.max(similarity(a.key, key), similarity(normalizeQuestion(a.question), words)) }))
      .filter((x) => x.score >= 0.5)
      .sort((x, y) => y.score - x.score || y.a.lastUsed - x.a.lastUsed);
    for (const { a } of scored) {
      if (CHOICE.has(f.kind) && (f.options?.length || f.kind !== "combobox")) {
        const opt = exactOption(f, a.answer);
        if (opt) out.push(single(`ans:${a.key}`, "answer", opt.label, `Your answer to "${a.question}"`));
      } else out.push(single(`ans:${a.key}`, "answer", a.answer, `Your answer to "${a.question}"`));
    }
  }
  return { category: "other", entries: unique(out) };
}

/**
 * The fields of the address (or name) block the focused field belongs to: the largest
 * container around it that still holds one field per part, keyed by part, in page order.
 */
export function blockFields(doc: Document, fields: FieldDescriptor[], focusedId: string, category: "address" | "name", attr = FIELD_ATTR): Record<string, FieldDescriptor> {
  const focused = fields.find((f) => f.id === focusedId);
  const el = findElements(doc, focusedId, attr)[0];
  if (!focused || !el) return {};
  const members = fields.flatMap((f) => {
    const c = fieldCategory(f);
    const el = findElements(doc, f.id, attr)[0];
    return el && c.category === category && "part" in c ? [{ f, part: c.part as string, el }] : [];
  });
  const own = members.find((m) => m.f.id === focusedId);
  if (!own) return {};
  let best: Record<string, FieldDescriptor> = { [own.part]: focused };
  for (let anc: Element | null = el.parentElement; anc && anc !== doc.documentElement; anc = anc.parentElement) {
    const inside = members.filter((m) => anc!.contains(m.el));
    const parts = inside.map((m) => m.part);
    if (new Set(parts).size !== parts.length) break; // a second block starts here
    if (parts.length > Object.keys(best).length) best = Object.fromEntries(inside.map((m) => [m.part, m.f]));
  }
  return best;
}
