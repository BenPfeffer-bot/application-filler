/**
 * Answer memory: answers the candidate gives on forms (or saves in settings), kept on this
 * device and reused on later forms. Sensitive questions and values are never remembered.
 */
import { answerKey, questionClass } from "./eligibility.ts";
import { placesIn } from "./places.ts";
import type { Extra } from "./profile.ts";

export type RememberMode = "ask" | "always" | "never";

/** A question the candidate asked never to remember: normalized key plus the wording they saw. */
export interface NeverEntry {
  key: string;
  question: string;
}

export interface Answer {
  question: string;
  /** `answerKey` of the question: merges rewordings ("Willing to relocate?" / "Are you willing to relocate?"), not countries. */
  key: string;
  answer: string;
  /** Options the question offered when the answer was given (choice questions only). */
  options?: string[];
  source: "saved" | "learned";
  /** Site the answer was learned on, e.g. "boards.greenhouse.io". */
  host?: string;
  lastUsed: number;
  count: number;
  /** Set on upgrade: the value may be wrong, so it is not used until the candidate confirms it in Settings. */
  needsConfirm?: boolean;
}

/** An answer as sent to the model, which cites it by `id`. */
export interface PromptAnswer extends Extra {
  id: string;
  source: "saved" | "learned";
}

/** A stored answer as callers may give it: without a source it counts as saved, and ids can be given here. */
export type GivenAnswer = Extra & Partial<PromptAnswer>;

/** The answers as the model cites them. Ids that are missing or repeated are all given again, by position. */
export function promptAnswers(given: GivenAnswer[]): PromptAnswer[] {
  const ids = new Set(given.map((e) => e.id).filter(Boolean));
  return given.map((e, i) => ({ id: ids.size === given.length ? e.id! : `a${i + 1}`, label: e.label, value: e.value, source: e.source ?? "saved" }));
}

/** What the content script reports when the candidate answers a field themselves. */
export interface CapturedAnswer {
  question: string;
  answer: string;
  options?: string[];
}

const STOPWORDS = new Set(
  "a an the are is am be you your yours do does did will would can could have has please for this that these those in on at to of with role position job company us our we currently now or and if any".split(
    " ",
  ),
);

export function normalizeQuestion(q: string): string {
  const words = q
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((w) => w && !STOPWORDS.has(w));
  return Array.from(new Set(words)).sort().join(" ");
}

// Demographic / voluntary self-identification questions: only ever answered from settings.
const EEO_RE = /\b(gender|sex|race|racial|ethnic\w*|hispanic|latin[oax]|veteran|disabilit\w*|sexual orientation|transgender|pronouns?|lgbt\w*|marital|religio\w*)\b/i;
// Identity, financial and secret data: never stored.
const SECRET_RE =
  /\b(password|passcode|pin|ssn|social security|national (insurance|id\w*)|insurance number|passport|tax (id|number)|tin|sin number|driver'?s? licen[cs]e number|licen[cs]e number|credit card|card number|cvv|cvc|iban|bank|account number|routing|date of birth|birth ?date|dob)\b/i;
const SECRET_VALUE_RE = /\b\d{3}-\d{2}-\d{4}\b|\b(?:\d[ -]?){13,19}\b/; // SSN pattern, card-like digit runs

export function isEeoQuestion(q: string): boolean {
  return EEO_RE.test(q);
}

/** True when a question/answer must never be remembered automatically. */
export function isSensitive(question: string, answer: string): boolean {
  return SECRET_RE.test(question) || SECRET_VALUE_RE.test(answer) || isEeoQuestion(question);
}

/** Free-text essays are job-specific; reusing them on another application would be wrong. */
export const MAX_REMEMBERED_LENGTH = 200;

/** True for an eligibility question that names no country: an answer to it can't be told from one about another country. */
function placelessEligibility(question: string): boolean {
  return questionClass(question) === "eligibility" && !placesIn(question).length;
}

export function shouldRemember(c: CapturedAnswer, neverKeys: Set<string>): boolean {
  const a = c.answer.trim();
  if (!a || a.length > MAX_REMEMBERED_LENGTH) return false;
  if (isSensitive(c.question, a)) return false;
  if (questionClass(c.question) === "employer" || placelessEligibility(c.question)) return false;
  // Entries made before keys carried the country hold the bare normalized question.
  return !neverKeys.has(answerKey(c.question)) && !neverKeys.has(normalizeQuestion(c.question));
}

/**
 * Merge newly captured answers into the store: the same learned question is updated in place.
 * Settings win: a question answered there is never changed from a form.
 */
export function mergeAnswers(store: Answer[], captured: CapturedAnswer[], host: string, neverKeys: Set<string>, now = Date.now()): Answer[] {
  const out = store.map((a) => ({ ...a }));
  for (const c of captured) {
    if (!shouldRemember(c, neverKeys)) continue;
    const key = answerKey(c.question);
    if (!key || out.some((a) => a.source === "saved" && a.key === key)) continue;
    const hit = out.find((a) => a.key === key);
    if (hit) {
      Object.assign(hit, { question: c.question, answer: c.answer.trim(), options: c.options, host, lastUsed: now, count: hit.count + 1 });
    } else {
      out.push({ question: c.question, key, answer: c.answer.trim(), options: c.options, source: "learned", host, lastUsed: now, count: 1 });
    }
  }
  return out;
}

/** What became of answers given on a form, by key: stored, or not because Settings already answers the question. */
export interface Remembered {
  stored: string[];
  kept: string[];
}

/** Read off the store after a merge. An answer awaiting confirmation isn't used, so it doesn't count as stored. */
export function remembered(store: Answer[], captured: CapturedAnswer[]): Remembered {
  const out = { stored: new Set<string>(), kept: new Set<string>() };
  for (const c of captured) {
    const key = answerKey(c.question);
    const same = key ? store.filter((a) => a.key === key) : [];
    if (same.some((a) => a.source === "saved")) out.kept.add(key);
    else if (same.some((a) => !a.needsConfirm && a.answer === c.answer.trim())) out.stored.add(key);
  }
  return { stored: [...out.stored], kept: [...out.kept] };
}

/** Counts one form's remembered questions, each once however often it is corrected. `kept`: only Settings' were there. */
export function rememberTally(): (r: Remembered) => { saved: number; kept: boolean } {
  const stored = new Set<string>();
  const kept = new Set<string>();
  return (r) => {
    r.stored.forEach((k) => stored.add(k));
    r.kept.forEach((k) => kept.add(k));
    return { saved: stored.size, kept: !stored.size && kept.size > 0 };
  };
}

/** Saved answers typed in settings (the old "extra answers"). Replaces previous saved ones. */
export function setSavedAnswers(store: Answer[], extras: Extra[], now = Date.now()): Answer[] {
  const learned = store.filter((a) => a.source === "learned");
  const saved = extras
    .filter((e) => e.label.trim() && e.value.trim())
    .map((e) => ({ question: e.label.trim(), key: answerKey(e.label), answer: e.value.trim(), source: "saved" as const, lastUsed: now, count: 1 }));
  const savedKeys = new Set(saved.map((s) => s.key));
  return [...saved, ...learned.filter((l) => !savedKeys.has(l.key))];
}

/**
 * Stored answers brought to the current rules; none is dropped. Earlier versions let an answer given on a form
 * replace one about another country or one from Settings, so eligibility answers that may be wrong wait for the
 * candidate to confirm them. Idempotent.
 */
export function migrateAnswers(answers: Answer[]): Answer[] {
  return answers.map((a) => {
    const out = { ...a, key: answerKey(a.question) };
    const replaced = a.count > 1 && questionClass(a.question) === "eligibility";
    if (replaced || (a.source === "learned" && placelessEligibility(a.question))) out.needsConfirm = true;
    return out;
  });
}

/** An answer the candidate confirmed or edited in Settings: theirs from now on, and used again. */
export function confirmAnswer(a: Answer, edit: { question: string; answer: string } = a): Answer {
  const { needsConfirm: _, ...rest } = a;
  return { ...rest, question: edit.question, answer: edit.answer, key: answerKey(edit.question), source: "saved", count: 1 };
}

/**
 * The entry "Never remember" adds for an answer. An eligibility question naming no place is never remembered anyway;
 * under its bare key the entry would also block the same question about a country ("us" is a stopword), so it is marked.
 */
export function neverEntry(a: Answer): NeverEntry {
  const key = answerKey(a.question);
  return { key: placelessEligibility(a.question) ? `${key} @` : key, question: a.question };
}

/**
 * Answers that may be used at all: never one awaiting confirmation, a learned one about a particular employer, nor a
 * learned one to a question Settings also answers (the Settings page saves its whole list, so a row added there leaves both).
 */
export function usableAnswers(store: Answer[]): Answer[] {
  const saved = new Set(store.filter((a) => a.source === "saved").map((a) => a.key));
  return store.filter((a) => !a.needsConfirm && !(a.source === "learned" && (saved.has(a.key) || questionClass(a.question) === "employer")));
}

/** Answers for the model, most recent first; saved answers win over learned ones. */
export function answersForPrompt(store: Answer[]): PromptAnswer[] {
  return usableAnswers(store)
    .sort((a, b) => (a.source === b.source ? b.lastUsed - a.lastUsed : a.source === "saved" ? -1 : 1))
    .map((a, i) => ({ id: `a${i + 1}`, label: a.question, value: a.answer, source: a.source }));
}
