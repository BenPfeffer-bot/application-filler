/**
 * Draft answers for open questions ("Why do you want to work here?", "Tell us about a project
 * you're proud of"). Drafts are written only when the candidate asks for one in the review panel,
 * from their own profile and the job posting on the page, and are never filled in silently.
 */
import { z } from "zod";
import { fieldClass } from "./eligibility.ts";
import type { FieldDescriptor } from "./fields.ts";
import type { Extra, Profile } from "./profile.ts";

export type Tone = "direct" | "warm" | "formal";
/** "shorter" and "specific" rework the previous draft. */
export type Variant = "default" | "shorter" | "specific";

export interface Limit {
  chars?: number;
  words?: number;
}

export interface DraftOptions {
  /** Cover letter boxes are left alone unless the candidate turns this on. */
  coverLetters?: boolean;
}

const COVER = /\bcover ?letter\b|\banschreiben\b|lettre de motivation/i;
/** Boxes for anything else, logistics, links and demographics: never drafted. */
const NOT_OPEN =
  /\b(additional (information|info|details|comments)|anything else|other information|comments?|notes?|hear about|referr\w*|how many|how much|salary|compensation|pay\b|notice period|start date|when (can|could) you|sponsor\w*|authori[sz]\w*|relocat\w*|address|phone|e-?mail|linkedin|website|url|link|gender|race|ethnic\w*|veteran|disabilit\w*|pronouns?|sexual orientation)\b/i;
/** Questions about motivation, fit or experience. */
const OPEN =
  /\bwhy\b|\bwhat (excites|interests|attracts|motivates|draws|makes|would|do you|are you|is your|has been)\b|\btell us\b|\bdescribe (a|an|one|your|how|the|when|what|why)\b|\bexplain\b|\bshare (a|an|one|an example)\b|\bhow (would|have|do|did|will) you\b|\bmotivat\w*|\binterest(ed)? in\b|\bpassion\w*|\bproud\w*|\b(good|great|right|strong) fit\b|\bfit for\b|\bstand out\b|\bstrengths?\b|\bweakness\w*|\bchalleng\w*|\baccomplish\w*|\bachievement\w*|\bexample of\b|\ba time (when|you)\b|\babout yourself\b|\bcontribut\w*/i;

const labelText = (f: FieldDescriptor) => `${f.label} ${f.placeholder}`.replace(/\s+/g, " ").trim();

/** A free-text question about motivation, fit or experience: the kind of field a draft helps with. */
export function isOpenQuestion(f: FieldDescriptor, opts: DraftOptions = {}): boolean {
  const long = f.kind === "textarea" || (f.kind === "text" && (f.maxLength ?? 0) >= 250);
  if (!long || f.block) return false; // role descriptions inside Work Experience blocks come from the CV
  const text = labelText(f);
  if (COVER.test(text)) return Boolean(opts.coverLetters);
  if (NOT_OPEN.test(f.label)) return false;
  return OPEN.test(f.label) || (f.kind === "textarea" && /\?\s*(\(optional\))?$/i.test(f.label) && f.label.length >= 20);
}

const num = (s: string) => Number(s.replace(/[,.\s]/g, ""));

/** Length limit from maxlength and from the label or placeholder ("max 150 words", "500 characters"). */
export function answerLimit(f: FieldDescriptor): Limit {
  const text = labelText(f);
  const limit: Limit = {};
  const chars = /(\d[\d,.]*)\s*(?:characters?|chars?|zeichen|caract[eè]res?)\b/i.exec(text);
  const words = /(\d[\d,.]*)\s*(?:words?|w[oö]rter)\b/i.exec(text);
  const c = [f.maxLength, chars ? num(chars[1]) : undefined].filter((n): n is number => Boolean(n && n > 0));
  if (c.length) limit.chars = Math.min(...c);
  if (words && num(words[1]) > 0) limit.words = num(words[1]);
  return limit;
}

export const countWords = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;

export function withinLimit(text: string, limit: Limit): boolean {
  return (!limit.chars || text.length <= limit.chars) && (!limit.words || countWords(text) <= limit.words);
}

/** Hard cap: cut at the last full sentence that fits (or the last whole word when none does). */
export function fitToLimit(text: string, limit: Limit): string {
  let t = text.trim();
  if (withinLimit(t, limit)) return t;
  if (limit.words) t = t.split(/(\s+)/).slice(0, limit.words * 2 - 1).join("");
  if (limit.chars && t.length > limit.chars) t = t.slice(0, limit.chars);
  const ends = [...t.matchAll(/[.!?](?=\s|$)/g)].map((m) => m.index! + 1);
  const cut = ends.length ? ends[ends.length - 1] : Math.max(t.lastIndexOf(" "), 0) || t.length;
  return t.slice(0, cut).trim();
}

const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG", "FORM", "INPUT", "SELECT", "TEXTAREA", "BUTTON", "NAV", "FOOTER", "IFRAME", "OPTION"]);
const BLOCK = /^(P|DIV|LI|UL|OL|H[1-6]|SECTION|ARTICLE|HEADER|MAIN|TR|TD|TH|BR|DT|DD|BLOCKQUOTE|PRE)$/;

/**
 * The job posting as plain text: the page's visible text outside forms (title, company,
 * responsibilities, requirements), capped so a long page doesn't crowd out the profile.
 */
export function postingText(doc: Document, cap = 8000): string {
  const win = doc.defaultView;
  const parts: string[] = [];
  let size = 0;
  const walk = (n: Node) => {
    if (size > cap) return;
    if (n.nodeType === 3) {
      const t = (n.textContent ?? "").replace(/\s+/g, " ");
      if (t.trim()) {
        parts.push(t);
        size += t.length;
      }
      return;
    }
    if (n.nodeType !== 1) return;
    const el = n as HTMLElement;
    if (SKIP.has(el.tagName.toUpperCase()) || el.id === "application-filler-review" || el.hidden || el.getAttribute("aria-hidden") === "true") return;
    const s = win?.getComputedStyle(el);
    if (s && (s.display === "none" || s.visibility === "hidden")) return;
    for (const c of Array.from(el.childNodes)) walk(c);
    if (BLOCK.test(el.tagName.toUpperCase())) parts.push("\n");
  };
  if (doc.body) walk(doc.body);
  return parts
    .join("")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .join("\n")
    .slice(0, cap);
}

export interface DraftInput {
  question: string;
  limit: Limit;
  /** Job posting text from the page (may be empty). */
  posting: string;
  pageTitle: string;
  tone: Tone;
  variant: Variant;
  /** The draft being reworked, for "shorter" and "specific". */
  previous?: string;
}

export const DraftResponseSchema = z.object({
  /** The draft, ready to paste: first person, no greeting or placeholders. */
  answer: z.string(),
  /** Profile facts the draft relies on, as short phrases, so the candidate can check them. */
  based_on: z.array(z.string()),
});
export type DraftResponse = z.infer<typeof DraftResponseSchema>;

export interface DraftRequest {
  system: string;
  user: string;
}

export interface DraftClient {
  draft(req: DraftRequest): Promise<DraftResponse>;
}

export const DRAFT_SYSTEM_PROMPT = `You draft answers to open questions on job applications ("Why do you want to work here?", "Why are you a good fit?", "Tell us about a project you're proud of"). The candidate will read and edit your draft before submitting it.

Rules:
- Write as the candidate, in the first person, in plain and specific language. No greeting, sign-off, title, or placeholders in brackets.
- Use only facts about the candidate that are in <profile> or <your_answers>: their roles, employers, dates, projects, skills, education and results. Never invent experience, numbers, metrics, team sizes, tools, clients or outcomes; when the profile gives no number, write without one. Never claim the candidate used a technology, worked in a domain or held a responsibility that the profile doesn't show.
- Don't overstate. Say what the candidate did, in the role where they did it. No claims of frequency or extent the profile doesn't state ("every day", "always", "throughout my career", "all my work"), and don't stretch one role's work to the whole career. Tie a skill or tool to a role only when that role's description names it; otherwise mention it without a place ("I work in SQL and Python").
- When the posting asks for something the profile doesn't show directly (a domain, product or task the candidate hasn't done), don't claim it: say which related experience carries over and how, e.g. "My ledger work at X is close to this: ...". Never write "I already do this" about the posting's own work unless the profile shows exactly that.
- Make it about this job: name one to three concrete requirements, products or responsibilities from <job_posting> and connect each to a specific fact from the profile. Say nothing about the company beyond what the posting says. Without a posting, write from the question and the page title, with no claims about the company.
- When the candidate comes from another field, connect their background honestly: name the transferable skill and where they used it, in the target role's language, without implying they have done the target job.
- No filler or clichés: no "I am excited / thrilled / passionate", "dynamic", "fast-paced", "leverage", "synergy", "team player", "I believe I would be a great fit"; no strings of adjectives; don't restate the question.
- Length: stay well within the limit given. Without a limit, write 120 to 180 words. Short paragraphs; no bullet points unless the question asks for a list.
- based_on: each profile fact you used, as a short phrase (e.g. "Backend Engineer at Parcelwise, 2018-2021: settlement service in Go").`;

const TONE: Record<Tone, string> = {
  direct: "Direct: short sentences, straight to the point.",
  warm: "Warm: friendly and personal, still specific.",
  formal: "Formal: polished and professional, no contractions.",
};

function limitText(limit: Limit): string {
  const parts: string[] = [];
  // Aim below the hard cap: the draft is cut at a sentence boundary if it runs over.
  if (limit.chars) parts.push(`at most ${limit.chars} characters including spaces (aim for about ${Math.floor(limit.chars * 0.8)})`);
  if (limit.words) parts.push(`at most ${limit.words} words (aim for about ${Math.floor(limit.words * 0.85)})`);
  return parts.length ? parts.join(" and ") : "none given: 120 to 180 words";
}

export function buildDraftRequest(input: DraftInput, profile: Profile, extras: Extra[], today: Date = new Date()): DraftRequest {
  const task =
    input.variant === "shorter" && input.previous
      ? `Rewrite <previous_draft> about half as long, keeping its strongest specific point.`
      : input.variant === "specific" && input.previous
        ? `Rewrite <previous_draft> with more concrete detail: the specific project, tool or result from the profile, and the specific requirement from the posting it answers. Cut general statements.`
        : `Draft the candidate's answer to the question.`;
  // A draft never needs them, and can't be held to the place or employer they are about.
  const answers = extras.filter((e) => !["eligibility", "employer"].includes(fieldClass(e) ?? ""));
  const user = [
    `Today's date: ${today.toISOString().slice(0, 10)}`,
    input.pageTitle ? `Page: ${input.pageTitle}` : "",
    input.posting.trim() ? `<job_posting>\n${input.posting.trim()}\n</job_posting>` : "<job_posting>\n(no job posting text found on the page)\n</job_posting>",
    `<profile>\n${JSON.stringify(profile, null, 1)}\n</profile>`,
    `<your_answers>\n${JSON.stringify(answers.map((e) => ({ question: e.label, answer: e.value })), null, 1)}\n</your_answers>`,
    `<question>${input.question}</question>`,
    `Length limit: ${limitText(input.limit)}`,
    `Tone: ${TONE[input.tone]}`,
    input.previous && input.variant !== "default" ? `<previous_draft>\n${input.previous}\n</previous_draft>` : "",
    task,
  ]
    .filter(Boolean)
    .join("\n\n");
  return { system: DRAFT_SYSTEM_PROMPT, user };
}
