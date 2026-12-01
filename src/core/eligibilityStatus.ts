/**
 * A status named in an option or a stored answer ("US citizen", "Permanent resident"). A plain "authorized: Yes" may come
 * from a visa holder, so a status is proven only by a stored answer that names the same one for the same place.
 */
import { norm, splitYesNo, unreadable } from "./match.ts";
import { maskNames, NATIONALITIES, placesIn } from "./places.ts";
import type { Side } from "./eligibilityKind.ts";

/** Read in this order; each takes its words out of the text. */
const STATUS: Array<[key: string, words: RegExp]> = [
  ["noncitizen", /\bnon ?citizens?\b/g],
  ["greencard", /\bgreen ?cards?\b/g],
  ["permanent", /\b(?:lawful )?permanent residen(?:ts?|ce|cy)\b|\bresidente?s? permanente?s?\b|\bcarte de resident\b|\bpermanent verblijf\b|\bniederlassung\w*/g],
  ["settled", /\b(?:pre )?settled\b|\bindefinite leave(?: to remain)?\b|\bleave to remain\b|\bilr\b|\bunbefristet\w*|\bansassig\b/g],
  ["resident", /\bresiden(?:t|ts|te|tes|ti|ce|cy)\b|\bingezetene\b/g],
  ["citizen", /\bcitizens?(?:hip)?\b|\bcitoyen\w*|\b\w*burger(?:in|innen|s)?\b|\bciudadan\w*|\bcittadin\w*|\bcidada\w*/g],
  ["national", /\bnationals?\b|\bnationalit\w*|\bressortissant\w*|\b\w*angehorig\w*|\bnacional(?:es|idad|idade)?\b|\bnazionalita\b|\bonderdaan\b/g],
  ["passport", /\bpassports?\b|\bpasseport\b|\breisepass\b|\bpasaporte\b|\bpassaporto\b|\bpaspoort\b|\bpassaporte\b/g],
  ["refugee", /\brefugees?\b|\basylees?\b|\basylum\b|\bprotected person\b|\brefugie\w*|\bfluchtling\w*|\brefugiad\w*|\brifugiat\w*|\bvluchteling\w*/g],
  ["other", /\bdaca\b|\btps\b|\bdual\b|\bcommonwealth\b|\bus person\b|\bnaturali[sz]ed\b|\bborn\b|\bstamp \d|\bparole\w*|\b(?:non ?)?immigrants?\b|\btribal\b|\b[fj] ?1\b/g],
];
/** A nationality standing alone; only those of `NATIONALITIES` have a known place. */
const NATIONALITY =
  /^(?:\w+(?:ish|ese|ian|ean)|francais\w*|allemande?s?|suisses?|belges?|europeen\w*|deutscher?|osterreicher\w*|schweizer\w*|franzos\w*|espanol\w*|frances\w*|aleman\w*|italian[oaie]|tedesc[oaih]+|svizzer[oaie]|europe[oaie]|nederlanders?|nederlandse|belg\w*|portugues\w*|brasileir\w*|europeu\w*|europeia\w*)$/;
/** Statuses that give the right to work where they are held. */
const PROVING = new Set(["citizen", "national", "permanent", "greencard"]);
const FILLER = /\b(?:i am|i m|an?|the|of|holder|status|lawful|or|plc)\b/g;

export interface Status {
  keys: string;
  /** Places it names; a green card is a US one. */
  places: string[];
  /** Nothing else is said: no "not", "pending", "spouse of", no text that can't be read. */
  pure: boolean;
  /** Its own Yes or No before it. */
  lead: Side | null;
  /** The words beside the status, places masked as "plc". */
  left: string;
}

/** The status a text names, or null when it names none. */
export function statusOf(text: string): Status | null {
  const yesNo = splitYesNo(text);
  // "I am a", "I have a", "I hold a": the status, said by its holder.
  const said = (yesNo ? yesNo.rest : text).replace(/^\s*i(?:(?:'|’| a)m|\s+(?:have|hold))\s+(?:an?\s+)?/i, "");
  const known = Object.hasOwn(NATIONALITIES, norm(said));
  const own = known || NATIONALITY.test(norm(said)) ? "citizen" : null;
  let rest = norm(maskNames(said));
  const keys = new Set<string>(own ? [own] : []);
  for (const [key, words] of STATUS) {
    const left = rest.replace(words, " ");
    if (left !== rest) keys.add(key);
    rest = left;
  }
  // A capital after "in" or "of" may have hidden one among the names.
  for (const [key, words] of STATUS) if (!keys.size && norm(said).search(words) >= 0) keys.add(key);
  if (!keys.size) return null;
  const places = new Set(placesIn(said));
  if (keys.has("greencard")) places.add("US");
  const left = own ? "" : rest.replace(/\s+/g, " ").trim();
  return { keys: [...keys].sort().join("+"), places: [...places].sort(), pure: !unreadable(said) && (known || (!own && !rest.replace(FILLER, " ").trim())), lead: yesNo?.side ?? null, left };
}

/** Whether a status gives the right to work in `places`: nothing else said, and its own places (or `where`) are those. */
const proves = (s: Status, where: string[], places: string[]) => s.pure && s.keys.split("+").every((k) => PROVING.has(k)) && samePlaces(s.places.length ? s.places : where, places);

/** A stored answer that is only a status: whether it says they may work in `places`. Null when it is no such answer. */
export function statusProves(value: string, label: string, places: string[]): boolean | null {
  const s = statusOf(value);
  return !s || s.lead ? null : proves(s, placesIn(label), places);
}

/** A note that is a status ("US citizen", "green card"): whether it gives the right to work in `places`. */
export function noteProves(note: string, places: string[]): boolean {
  const s = statusOf(note);
  return !!s && !s.lead && proves(s, places, places);
}

export const samePlaces = (a: string[], b: string[]): boolean => a.length > 0 && [...a].sort().join("+") === [...b].sort().join("+");

/** Whether a stored answer names the very status an option names, for the question's place. */
export function sameStatus(option: Status, stored: { value: string; label: string }, places: string[]): boolean {
  const s = statusOf(stored.value);
  if (!s || !s.pure || !option.pure || s.keys !== option.keys) return false;
  return samePlaces(s.places.length ? s.places : placesIn(stored.label), places) && samePlaces(option.places.length ? option.places : places, places);
}
