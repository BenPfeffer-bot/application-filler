/**
 * What narrows an eligibility statement: a basis ("part-time"), a purpose other than to work ("to start"), a role, a
 * company, a document ("a new visa", "H-1B"), "near" or "foreseeable". In an answer each has to be in the question, or
 * the answer may say less than it seems to ("No, I don't need sponsorship to start"). Read on `words` text, visa codes
 * marked "visacode" (`marked`).
 */
import { VISA_CODE } from "./places.ts";

/** The words of a claim that narrow nothing: who, the verb, the right or the need, its place ("plc"), how it is put. */
const CORE = new Set(
  (
    "i you we am m are re is be been being do does did will would shall should not no never have has had hold holds possess got can could may " +
    "a an the any of form type kind order and or to in within inside into for on with at from by without " +
    "authorized authorised authorization authorisation eligible entitled permitted allowed able free legally lawfully legal fully already " +
    "work works working employed employment accept live right rights permission permit permits valid full unrestricted basis appropriate proper " +
    "need needs needing needed require requires requiring required requirement necessary sponsor sponsors sponsorship sponsoring sponsored " +
    "visa visas immigration assistance support based plc"
  ).split(" "),
);
/** Words of the other languages' shapes that narrow, as in English: a post, a company, full time, this country, to obtain. */
export const FOREIGN_QUALIFIERS = new Set(
  (
    "poste emploi temps plein partiel entreprise employeur votre notre obtenir ce cette pays " +
    "stelle vollzeit teilzeit unternehmen arbeitgeber land diesem " +
    "puesto empleo empresa empleador obtener pais este " +
    "posizione azienda datore ottenere paese questo " +
    "functie bedrijf werkgever dit " +
    "cargo emprego empregador obter org"
  ).split(" "),
);
/** Words of time; whether they narrow is decided apart (`timeless`, `timed`). "Near" and "foreseeable" stay. */
const TIMES =
  /\b(?:at (?:this|any) time|at present|any time|future|now|currently|presently|today|later|maintenant|actuellement|avenir|futur|jetzt|derzeit|zukunft|kunftig|ahora|actualmente|futuro|ora|attualmente|nu|momenteel|toekomst|agora|atualmente)\b/g;
/** "any employer": none in particular, so it narrows nothing; nor does "employer sponsorship", the plain name of the thing. */
const ANY_EMPLOYER = /\b(?:any|an) (?:employer|company)\b|\b(?:employer|company) (?=sponsor)/g;
/** "part time" is one word here: "full" alone is a right's adjective ("full work rights"). */
const joined = (t: string) => t.replace(/\b(full|part) time\b/g, "$1time");

/** A text with its visa codes marked, before `words` masks them as places. */
export const marked = (raw: string) => raw.replace(VISA_CODE, " visacode ");

/** The words of a statement that narrow it. `foreign`: the other languages' shape words, which are core but for `FOREIGN_QUALIFIERS`. */
export function narrowing(t: string, foreign: Set<string>): string[] {
  return joined(t)
    .replace(TIMES, " ")
    .replace(ANY_EMPLOYER, " ")
    .split(" ")
    .filter((w) => w && !CORE.has(w) && !(foreign.has(w) && !FOREIGN_QUALIFIERS.has(w)));
}

/** The words a question holds, for an answer's qualifiers. A visa code is held by none: a question names one as an example. */
export const held = (t: string): Set<string> => new Set(joined(t).split(" ").filter((w) => w !== "visacode"));

/** Qualifiers of one class: purposes, and bases. */
const PURPOSES = "obtain|retain|extend|renew|maintain|acquire|keep|continue|begin|start|commence|remain|stay|get|secure|transfer";
const CLASSES = [PURPOSES, "fulltime|parttime"].map((v) => new RegExp(`\\b(?:${v})(?: (?:(?:or|and or|and) )?(?:to )?(?:${v}))* (?:or|and or|and) (?:to )?(?:${v})\\b`, "g"));

/**
 * Whether an answer's narrowing words (`said`) take each of the question's joined qualifiers whole: to "start or continue",
 * "full time or part time", an answer about one of them says less than is asked ("No, I don't need sponsorship to start").
 */
export function pairsWhole(asked: string, said: string[]): boolean {
  const text = joined(asked);
  return CLASSES.every((re) =>
    [...text.matchAll(re)].every((m) => {
      const pair = m[0].split(" ").filter((w) => !["or", "and", "to"].includes(w));
      return !pair.some((w) => said.includes(w)) || pair.every((w) => said.includes(w));
    }),
  );
}

/** Of a stored row's question: the qualifiers that keep it from answering another (`rowFits`). */
const ROW =
  /\b(?:near|foreseeable|fulltime|parttime|obtain|retain|extend|renew|maintain|acquire|keep|continue|begin|start|commence|remain|stay|get|secure|transfer|become|new|entry|residence|residency|immigrant|nonimmigrant|temporary|temps|vollzeit|teilzeit|obtenir|obtener|ottenere|obter)\b/g;
const PRESENT = /\b(?:now|currently|presently|today|at (?:this time|present)|maintenant|actuellement|jetzt|derzeit|ahora|actualmente|ora|attualmente|nu|momenteel|agora|atualmente)\b/;
/** Later: its words, and a future form ("will", "would", "shall", "serez", "werden", "necesitara"), as answers read it (`LATER_ASKED`). */
const LATER = /\b(?:later|future|futur|avenir|zukunft|kunftig|futuro|toekomst|will|would|shall|aurez|serez|werden|wird|necesitara|requerira|sara|avra|zal|zult|precisara|tera)\b/;

/** A question's time ("now", "later", both) and the words of `ROW` it holds. */
function qualifiers(t: string): { time: string; words: Set<string> } {
  const any = /\bat any time\b/.test(t);
  const time = `${any || PRESENT.test(t) ? "now" : ""}+${any || LATER.test(t) ? "later" : ""}`;
  return { time, words: new Set(joined(t).match(ROW) ?? []) };
}

/**
 * Whether a stored row may answer a question of the same kind: a row asked about a time asks about that time only ("Do you
 * currently ...?" never answers "now or in the future", nor the reverse), and a basis, purpose or document it names has to
 * be the question's too. A row that names none answers any. Visa codes don't count here: a question names them as examples.
 */
export function rowFits(row: string, question: string): boolean {
  const r = qualifiers(row);
  const q = qualifiers(question);
  return (r.time === "+" || r.time === q.time) && [...r.words].every((w) => q.words.has(w));
}
