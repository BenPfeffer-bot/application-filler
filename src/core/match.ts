import type { FieldOption } from "./fields.ts";
import { countryCode, placesIn } from "./places.ts";

export function norm(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9+]+/g, " ")
    .trim();
}

/**
 * Text `norm` would erase, so nothing could read it: letters outside the Latin script, other digits, pictographs, flags,
 * and any symbol but "+" ("✗", "→", "≠"). Decided on the raw text: "Yes (только в Канаде)" is not "Yes".
 */
const UNREAD = /(?!\p{Script=Latin})\p{L}|(?![0-9])\p{Nd}|\p{Extended_Pictographic}|\p{Regional_Indicator}|(?!\+)\p{S}/u;
/** A letter that is not a-z once NFKD has split its accents off (they are marks, not letters): "ø", "ß", "æ", "ł". */
const UNFOLDED = /(?![A-Za-z])\p{L}/u;
/** A combining mark left after NFC: none that NFKD splits from a letter ("é"), but an overlay or a strike ("Y̶e̶s̶", "q́"). */
const LOOSE_MARK = /\p{M}/u;
export const unreadable = (text: string): boolean => UNREAD.test(text) || UNFOLDED.test(text.normalize("NFKD")) || LOOSE_MARK.test(text.normalize("NFC"));

/** The same text: by `norm`, unless one holds text `norm` erases; then letter for letter. */
export function sameText(a: string, b: string): boolean {
  if (!unreadable(a) && !unreadable(b)) return norm(a) === norm(b);
  const plain = (s: string) => s.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();
  return plain(a) === plain(b);
}

export type MatchGrade = "exact" | "synonym" | "contained";
export interface ChoiceMatch {
  option: FieldOption;
  grade: MatchGrade;
}
export type MatchMiss = "none" | "ambiguous";

const FAMILIES: string[][] = [
  // yes/no: en, fr, de, es, it, nl, pt
  ["yes", "y", "true", "i am", "i do", "i will", "oui", "ja", "si", "sim"],
  ["no", "n", "false", "i am not", "i do not", "i will not", "non", "nein", "nee", "nao"],
  // degrees: nothing finer than these three
  ["bachelor", "bachelor s", "bachelors", "bachelor degree", "bachelor s degree", "bachelors degree"],
  ["master", "master s", "masters", "master degree", "master s degree", "masters degree"],
  ["phd", "ph d", "doctorate", "doctorate degree", "doctoral degree", "doctor of philosophy", "dphil"],
];

const familyOf = (s: string): number => FAMILIES.findIndex((f) => f.includes(s));

/** A text that is Yes or No or starts with one, and what follows it. "Non-profit" and "N/A" do neither. */
export function splitYesNo(text: string): { side: "yes" | "no"; rest: string } | null {
  const start = text.trim();
  const clause = start.split(/[,;:(!–—]|\.(?=\s|$)| - /)[0];
  for (const head of [start, clause, start.split(/\s/)[0]]) {
    const i = familyOf(norm(head));
    if (i === 0 || i === 1) return { side: i === 0 ? "yes" : "no", rest: start.slice(head.length).replace(/^[\s,;:.!–—-]+/, "") };
  }
  return null;
}

export function yesNo(text: string): "yes" | "no" | null {
  return splitYesNo(text)?.side ?? null;
}

/** A list of country codes: at least 5 options that are all-caps strings of 2–3 letters. */
function isCodeList(options: FieldOption[]): boolean {
  return options.filter((o) => /^[A-Z]{2,3}$/.test(o.label.trim())).length >= 5;
}

const wordsOf = (s: string) => s.split(" ").filter(Boolean);
function containsRun(hay: string[], needle: string[]): boolean {
  for (let i = 0; i + needle.length <= hay.length; i++) {
    if (needle.every((w, j) => hay[i + j] === w)) return true;
  }
  return false;
}

const BACHELOR = FAMILIES.findIndex((f) => f.includes("bachelor"));
/** The French bachelor's degree, and also a permit: a degree only beside another name of one. */
const LICENCE = "licence";

/** The family of an option; one that gives several names of the same family belongs to it ("Licence / Bachelor"). */
function optionFamily(text: string): number {
  const parts = text.split("/").map(norm);
  const names = parts.filter((p) => p !== LICENCE || parts.length === 1).map(familyOf);
  if (names.length < parts.length && names.some((f) => f !== BACHELOR)) return -1;
  return names.length && names.every((f) => f === names[0]) ? names[0] : familyOf(norm(text));
}

/**
 * Pick the option for `value`. Order: exact value, exact label, synonym family, then whole-word containment.
 * More than one candidate at the first level that has any is "ambiguous".
 */
export function matchChoice(
  options: FieldOption[],
  value: string,
  o: { safeOnly?: boolean; anyOrder?: boolean } = {},
): ChoiceMatch | MatchMiss {
  const v = norm(value);
  if (!v) return "none";
  // An empty value is a placeholder ("Select...").
  const real = options.filter((x) => x.value !== "" && norm(x.label) !== "");
  const codes = isCodeList(real);
  const vCountry = countryCode(value);

  const unique = (list: FieldOption[]): FieldOption[] => {
    // A native select can repeat an option with the same value; that is one choice.
    // A value that just echoes the label carries no identity, so a repeated label stays two.
    const out: FieldOption[] = [];
    for (const x of list) {
      const dup = out.some((y) => y.value === x.value && norm(y.label) === norm(x.label) && norm(x.value) !== norm(x.label));
      if (!dup) out.push(x);
    }
    return out;
  };
  const level = (list: FieldOption[], grade: MatchGrade): ChoiceMatch | MatchMiss | null => {
    const u = unique(list);
    if (u.length === 0) return null;
    return u.length === 1 ? { option: u[0], grade } : "ambiguous";
  };

  const byValue = level(real.filter((x) => norm(x.value) === v), "exact");
  if (byValue) return byValue;
  const byLabel = level(real.filter((x) => norm(x.label) === v), "exact");
  if (byLabel) return byLabel;

  // Among higher degrees, "Licence" is one.
  const licence = !o.safeOnly && real.some((x) => optionFamily(x.label) > BACHELOR);
  const fam = licence && v === LICENCE ? BACHELOR : familyOf(v);
  const synonyms = real.filter((x) => {
    if (licence && fam === BACHELOR && norm(x.label) === LICENCE) return true;
    if (fam >= 0 && (optionFamily(x.label) === fam || optionFamily(x.value) === fam)) return true;
    if (vCountry) {
      const l = norm(x.label);
      const c = codes && /^[A-Z]{2}$/.test(x.label.trim()) ? x.label.trim() : countryCode(x.label);
      return c === vCountry && l !== "";
    }
    return false;
  });
  const bySynonym = level(synonyms, "synonym");
  if (bySynonym) return bySynonym;

  if (o.safeOnly || vCountry) return "none";
  const vw = wordsOf(v);
  const contained = real.filter((x) => {
    const lw = wordsOf(norm(x.label));
    if (!lw.length) return false;
    if (o.anyOrder) {
      return vw.every((w) => lw.includes(w)) || lw.every((w) => vw.includes(w));
    }
    return containsRun(lw, vw) || containsRun(vw, lw);
  });
  return level(contained, "contained") ?? "none";
}

const US_STATES =
  "AL Alabama,AK Alaska,AZ Arizona,AR Arkansas,CA California,CO Colorado,CT Connecticut,DE Delaware,DC District of Columbia,FL Florida,GA Georgia,HI Hawaii,ID Idaho,IL Illinois,IN Indiana,IA Iowa,KS Kansas,KY Kentucky,LA Louisiana,ME Maine,MD Maryland,MA Massachusetts,MI Michigan,MN Minnesota,MS Mississippi,MO Missouri,MT Montana,NE Nebraska,NV Nevada,NH New Hampshire,NJ New Jersey,NM New Mexico,NY New York,NC North Carolina,ND North Dakota,OH Ohio,OK Oklahoma,OR Oregon,PA Pennsylvania,RI Rhode Island,SC South Carolina,SD South Dakota,TN Tennessee,TX Texas,UT Utah,VT Vermont,VA Virginia,WA Washington,WV West Virginia,WI Wisconsin,WY Wyoming";
const STATE_NAMES = new Map(US_STATES.split(",").map((s) => [s.slice(0, 2), s.slice(3)]));

/** The comma parts of a place. A US state's code after the city is that state ("San Francisco, CA"), never a country. */
function placeParts(place: string): string[] {
  const parts = place.split(",").map((p) => p.trim()).filter((p) => norm(p));
  return parts.map((p, i) => (i === 1 ? (STATE_NAMES.get(p) ?? p) : p));
}

/** The country a part of a place is. Bare capitals ("US") are read as in a sentence: alone, they name none. */
const partCountry = (part: string) => countryCode(part) ?? (/^[A-Z.]{2,6}$/.test(part) ? (placesIn(`in ${part}`)[0] ?? null) : null);
const samePart = (a: string, b: string) => norm(a) === norm(b) || (partCountry(a) !== null && partCountry(a) === partCountry(b));

/** Every part of the place in the result, in order, the first being the result's first. */
function holdsParts(result: string[], place: string[]): boolean {
  let at = 0;
  return place.every((part, i) => {
    while (i > 0 && at < result.length && !samePart(result[at], part)) at++;
    return at < result.length && samePart(result[at++], part);
  });
}

/**
 * Pick the search result for a place, comma part by comma part. The results of a search are never
 * the whole list, so a city alone names no place; with more parts, a result that also has others is
 * "contained" when it is the only one.
 */
export function matchPlace(options: FieldOption[], place: string, o: { safeOnly?: boolean } = {}): ChoiceMatch | MatchMiss {
  const wanted = placeParts(place);
  if (!wanted.length) return "none";
  const holding = options.filter((x) => holdsParts(placeParts(x.label), wanted));
  const whole = holding.filter((x) => placeParts(x.label).length === wanted.length);
  if (whole.length > 1) return "ambiguous";
  if (whole.length) return { option: whole[0], grade: norm(whole[0].label) === norm(place) ? "exact" : "synonym" };
  if (o.safeOnly || !holding.length) return "none";
  if (holding.length > 1) return "ambiguous";
  return wanted.length > 1 ? { option: holding[0], grade: "contained" } : "none";
}
