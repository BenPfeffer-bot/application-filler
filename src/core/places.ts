import { norm } from "./match.ts";

const LANGS = ["en", "fr", "de", "es", "it", "nl", "pt"];
// ISO 3166-1 alpha-2 (plus Kosovo). Intl also knows retired codes such as "DD", so the list is explicit.
const ISO_CODES =
  "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW XK".split(" ");

const ALIASES: Record<string, string> = {
  USA: "US",
  "U.S.": "US",
  "U.S.A.": "US",
  "United States of America": "US",
  America: "US",
  UK: "GB",
  "U.K.": "GB",
  "Great Britain": "GB",
  Britain: "GB",
  Holland: "NL",
  "Czech Republic": "CZ",
  EU: "EU",
  "European Union": "EU",
  EEA: "EU",
};

let table: Map<string, string> | null = null;

function names(): Map<string, string> {
  if (table) return table;
  const t = new Map<string, string>();
  const add = (name: string, code: string) => {
    const k = norm(name);
    if (k.length > 2 && !t.has(k)) t.set(k, code);
  };
  for (const lang of LANGS) {
    const dn = new Intl.DisplayNames([lang], { type: "region", fallback: "none" });
    for (const code of ISO_CODES) {
      const n = dn.of(code);
      if (n && n !== code) add(n, code);
    }
  }
  for (const [alias, code] of Object.entries(ALIASES)) {
    t.set(norm(alias), code);
  }
  table = t;
  return t;
}

/** ISO-3166 alpha-2 code (or "EU") for a country's full name or alias; never for a bare code. */
export function countryCode(name: string): string | null {
  return names().get(norm(name)) ?? null;
}

const CAPS_ALIASES: Record<string, string> = { US: "US", USA: "US", UK: "GB", EU: "EU", EEA: "EU", UAE: "AE" };
/** A capitalised word that makes a company of the place or nationality before it: "Swiss Life", "U.S. Bank" (not "UK Post Brexit"). */
const ORG_WORDS = "Banks?|Life|Re|Airlines|Airways|Post|Telecom";
const ORG_AFTER = new RegExp(`^\\s+(?:National\\s+)?(?:${ORG_WORDS}|${ORG_WORDS.toUpperCase()})(?![\\p{L}\\p{N}:-]|\\s+(?:Study|Brexit)\\b)`, "u");
const BARE_CODE_RE = /(?<![\p{L}\p{N}])(?:U\.S\.A?\.?|U\.K\.|U\.A\.E\.?|US|USA|UK|EU|EEA|UAE)(?![\p{L}\p{N}])/gu;

/** Names `Intl` spells differently or lacks. Read by `placesIn` only, so matching of choices is unchanged. */
const PLACE_ALIASES: Record<string, string> = {
  "Hong Kong": "HK",
  "Hong Kong SAR": "HK",
  Macau: "MO",
  Macao: "MO",
  England: "GB",
  Scotland: "GB",
  Wales: "GB",
  "Northern Ireland": "GB",
};

/** Phrases that contain a place name or nationality: null names no place, a code names that place instead. */
const NOT_PLACES: Record<string, string | null> = {
  "latin america": null,
  "north america": null,
  "south america": null,
  "central america": null,
  "latin american": null,
  "north american": null,
  "south american": null,
  "central american": null,
  "american express": null,
  "new mexico": null,
  "new jersey": null,
  "new england": null,
  "new south wales": "AU",
  "british columbia": null,
  "jersey city": null,
  "credit suisse": null,
  "air france": null,
  "air canada": null,
  "telecom italia": null,
  georgia: null,
};

// Visa codes are also support levels, pay grades and racing classes: never a visa before a job noun or after "Level".
const JOB_NOUN = "(?:support|analysts?|traders?|engineers?|developers?|grades?|levels?|technicians?|helpdesk|racing)\\b";
/** What may stand between a code and a visa word: "Visa status: F1", "Visa (H4)". Not the end of a sentence. */
const GAP = "[\\s,:;()/\\[\\]\"'–—-]+";
// The optional second code: "L1/L2 support".
const BARE_VISA_CODE = `(?<!\\b(?:level|grade|tier|band|class|section)\\W+)\\b(?:H4|L1[AB]?|O1|E3|F1|J1)\\b(?!(?:${GAP}[A-Z]\\d)?${GAP}${JOB_NOUN})`;
const VISA_CONTEXT = "\\b(?:visa|status|permit|EAD|sponsorship)\\b";
const FEW_WORDS = `(?:${GAP}\\w+){0,3}${GAP}`;

/** Visa and permit names that say where they are valid. Short names need the word visa, route or permit. */
export const VISA_PLACES: { re: RegExp; code: string }[] = [
  { re: /\bh-?1b1?\b/i, code: "US" },
  { re: new RegExp(`\\b(?:H-4|L-1[AB]?|O-1|E-3|F-1|J-1)\\b(?!${GAP}${JOB_NOUN})`), code: "US" },
  // Without the hyphen the codes are common words ("L1 support", "F1 racing"): they need a visa word beside them.
  { re: new RegExp(`${BARE_VISA_CODE}${FEW_WORDS}${VISA_CONTEXT}|${VISA_CONTEXT}${FEW_WORDS}${BARE_VISA_CODE}`, "i"), code: "US" },
  { re: /\bgreen card\b/i, code: "US" },
  { re: /\bTN (?:visa|status|permit|professional)\b/, code: "US" },
  { re: /\b(?:Skilled Worker|Graduate|Global Talent|Tier [24])(?: \([^)]*\))? (?:visa|route|permit|sponsorship|sponsor licen[cs]e)\b/i, code: "GB" },
  { re: /\bblue card\b/i, code: "EU" },
];

/** Nationality adjectives; only read when capitalised. */
export const NATIONALITIES: Record<string, string> = {
  american: "US",
  british: "GB",
  irish: "IE",
  french: "FR",
  german: "DE",
  swiss: "CH",
  italian: "IT",
  spanish: "ES",
  dutch: "NL",
  portuguese: "PT",
  canadian: "CA",
  australian: "AU",
  european: "EU",
};

/** ISO code for a country name or a two-letter code, else null (used for structured data). */
export function codeOf(raw: string): string | null {
  const t = raw.trim();
  if (/^[A-Za-z]{2}$/.test(t)) {
    const up = t.toUpperCase();
    if (up === "UK") return "GB";
    if (up === "EU") return "EU";
    return ISO_CODES.includes(up) ? up : null;
  }
  const direct = countryCode(t);
  if (direct) return direct;
  const named = placesIn(t);
  return named.length === 1 ? named[0] : null;
}

interface Candidate {
  key: string[];
  /** null: a phrase that is explicitly not a place. */
  code: string | null;
  needCap: boolean;
  /** An explicit not-a-place phrase: wins a tie against a name of the same length. */
  phrase?: boolean;
}
let byFirst: Map<string, Candidate[]> | null = null;

/** Every name, alias, not-a-place phrase and nationality, indexed by first word, longest first. */
function candidates(): Map<string, Candidate[]> {
  if (byFirst) return byFirst;
  const m = new Map<string, Candidate[]>();
  const add = (phrase: string, code: string | null, needCap: boolean, isPhrase = false) => {
    const key = norm(phrase).split(" ");
    const list = m.get(key[0]) ?? [];
    list.push({ key, code, needCap, phrase: isPhrase });
    m.set(key[0], list);
  };
  for (const [k, code] of names()) if (k.length > 3 || k.includes(" ")) add(k, code, true);
  for (const [k, code] of Object.entries(PLACE_ALIASES)) add(k, code, true);
  for (const [k, code] of Object.entries(NATIONALITIES)) add(k, code, true);
  for (const [k, code] of Object.entries(NOT_PLACES)) add(k, code, false, true);
  for (const list of m.values()) list.sort((a, b) => b.key.length - a.key.length || Number(!!b.phrase) - Number(!!a.phrase));
  byFirst = m;
  return m;
}

/** A text without its accents. */
const plainText = (text: string) => text.normalize("NFKD").replace(/[̀-ͯ]/g, "");

/** The words of a text; `org` when the word is directly followed by one that makes a company of it. */
function wordsOfText(text: string): { w: string; cap: boolean; org: boolean; at: number }[] {
  const plain = plainText(text);
  return [...plain.matchAll(/[A-Za-z0-9+]+/g)].map((m) => ({
    w: m[0].toLowerCase(),
    cap: /^[A-Z]/.test(m[0]),
    at: m.index,
    // A single letter is the end of an abbreviation: its dot is not the end of a sentence ("U.S. Bank").
    org: ORG_AFTER.test(plain.slice(m.index + m[0].length).replace(m[0].length === 1 ? /^\./ : /^$/, "")),
  }));
}

/** How much of a text is read at each end: labels come from the page, and some patterns backtrack. */
const READ_AT_EACH_END = 1000;

/**
 * A text as it is read for its class and its places: white space runs collapsed (a line break stays one, since it
 * ends a sentence), and the middle of a long text left out. The question comes last, often after a preamble.
 */
export function readable(text: string): string {
  const t = text.replace(/\s+/g, (ws) => (ws.includes("\n") ? "\n" : " "));
  return t.length <= 2 * READ_AT_EACH_END ? t : `${t.slice(0, READ_AT_EACH_END)}\n${t.slice(-READ_AT_EACH_END)}`;
}

/** Longer than what `readable` reads: its middle is never seen. */
export const tooLong = (text: string): boolean => text.replace(/\s+/g, " ").length > 2 * READ_AT_EACH_END;

/**
 * Places a text names, sorted and unique. Reads capitals first: the pronoun "us" is not a place, so a bare
 * US/UK/EU counts only in a sentence that has lowercase letters. Country names count only when capitalised.
 */
export function placesIn(raw: string): string[] {
  const text = readable(raw);
  const found = new Set<string>();
  for (const sentence of text.split(/[?!\n]+|(?<!\.[A-Z])\.\s+/u)) {
    const lower = /\p{Ll}/u.test(sentence);
    for (const m of sentence.matchAll(BARE_CODE_RE)) {
      if (!lower && !m[0].includes(".")) continue;
      if (ORG_AFTER.test(sentence.slice(m.index + m[0].length))) continue;
      const code = CAPS_ALIASES[m[0].replace(/\./g, "")];
      if (code) found.add(code);
    }
  }
  for (const v of VISA_PLACES) if (v.re.test(text)) found.add(v.code);

  for (const h of namedPlaces(text)) found.add(h.code);
  return [...found].sort();
}

/** Places named by word in a text, with the span of each in `plainText(text)`. */
function namedPlaces(text: string): { code: string; from: number; to: number }[] {
  // All matches, longest first, each taking its words so "Guinea" is not read inside "Papua New Guinea".
  const words = wordsOfText(text);
  const index = candidates();
  const hits: { at: number; c: Candidate }[] = [];
  words.forEach((w, i) => {
    for (const c of index.get(w.w) ?? []) {
      if (i + c.key.length > words.length) continue;
      if (c.needCap && !w.cap) continue;
      if (c.key.every((k, j) => words[i + j].w === k)) hits.push({ at: i, c });
    }
  });
  hits.sort((a, b) => b.c.key.length - a.c.key.length || Number(!!b.c.phrase) - Number(!!a.c.phrase) || a.at - b.at);
  const used = new Array<boolean>(words.length).fill(false);
  // "(Royal) Bank of <place>" names a company, not a place. A lower-case "banco de ..." is any bank there.
  words.forEach((w, i) => {
    const bank = w.w === "bank" || (w.cap && /^ban(?:que|ca|co)$/.test(w.w));
    if (bank && /^(?:of|de|du|di|do|d)$/.test(words[i + 1]?.w ?? "")) {
      used[i] = used[i + 1] = true;
      let j = i + 2;
      if (words[j]?.w === "the") used[j++] = true;
      if (words[j]) {
        used[j] = true;
        if (words[j].w === "new" && words[j + 1]) used[j + 1] = true;
      }
    }
  });
  const out: { code: string; from: number; to: number }[] = [];
  for (const { at, c } of hits) {
    if (c.key.some((_, j) => used[at + j])) continue;
    c.key.forEach((_, j) => (used[at + j] = true));
    const last = words[at + c.key.length - 1];
    if (c.code && !last.org) out.push({ code: c.code, from: words[at].at, to: last.at + last.w.length });
  }
  return out;
}

/** A visa code as written in a label or answer ("H-1B", "F1", "TN"): a document, never a place. */
export const VISA_CODE = /(?<![\p{L}\p{N}])(?:H-?1B1?|H-?4|L-?1[AB]?|O-?1|E-?3|F-?1|J-?1|TN)(?![\p{L}\p{N}])/gu;
/** Capitalised words that are no name: a heading's, or "Plc" itself. */
const NOT_NAMES =
  "(?:Plc|Visas?|Sponsor\\w*|Work\\w*|Employ\\w*|Any|All|Our|The|This|That|An?|Your|Order|Future|Immigration|Compan\\w*|Permits?|Authori\\w*|Right|Legal\\w*|Countr\\w*|Which|Where|Full|Part|Us|US|Only|Less|More|Next)(?![\\w])";
const NAME = `(?!${NOT_NAMES})[A-Z][\\w&.'’-]*`;
const RUN = `${NAME}(?:,? (?:(?:of|de|&) )?${NAME}){0,4}`;
const TOWN = new RegExp(`(?<=(?<![\\w])(?:in|en|au|aux|em|na|nel|nella) (?:(?:the|la|le|den|der) )?)(?=\\S*[a-z])${RUN}`, "g");
const EMPLOYER_NAME = new RegExp(`(?<=(?<![\\w])(?:for|with|at|by|from|require|need|pour|bei|fur) (?:the )?)${RUN}`, "g");

/** Words of an eligibility question that are capitalised only in a title. */
const TITLE = /(?<=\S\s)(?:You|Work|Require|Need|Authori\w+|Eligible|Entitled|Legally|Will|Future)\b/;

/** Words that limit, whatever their capitals: "with Restrictions", "in Probation". A run with one is no name. */
const LIMITS = /\b(?:restrict\w*|probation\w*|season\w*|temporar\w*|limit\w*|status|capacity|conditions?|training)\b/i;
const orName = (token: string) => (run: string) => (LIMITS.test(run) ? run : token);

/** A text with the places, visa codes and other names in it replaced by "Plc" and "Org", to compare its wording only. */
export function maskNames(raw: string): string {
  const text = readable(raw);
  let plain = plainText(text);
  for (const h of namedPlaces(text).sort((a, b) => b.from - a.from)) plain = `${plain.slice(0, h.from)}Plc${plain.slice(h.to)}`;
  plain = plain
    .replace(BARE_CODE_RE, (m, at: number) => (ORG_AFTER.test(plain.slice(at + m.length)) || (!m.includes(".") && !/\p{Ll}/u.test(plain)) ? m : "Plc"))
    .replace(VISA_CODE, "Plc");
  // In a title any word is capitalised, so a capital says nothing about a name.
  return TITLE.test(plain) ? plain : plain.replace(TOWN, orName("Plc")).replace(EMPLOYER_NAME, orName("Org"));
}
