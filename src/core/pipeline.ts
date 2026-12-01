import { promptAnswers, type GivenAnswer } from "./answers.ts";
import { postingText } from "./drafts.ts";
import { readOptions, startRun, type ChoiceRun } from "./choice.ts";
import { TOO_LONG } from "./choose.ts";
import { jobPlace } from "./eligibility.ts";
import { applyAssignments, type CvFile, type FillResult } from "./fill.ts";
import { canBeAsked, extractFields, FILLING_ATTR, findElements, type FieldDescriptor } from "./fields.ts";
import { buildMatchRequest, responseToAssignments, type LlmClient } from "./llmMatcher.ts";
import type { Profile } from "./profile.ts";
import { buildReview, clearSession, startSession, type ReviewItem } from "./review.ts";
import { isLegalStatement, matchByRules, type Assignment } from "./ruleMatcher.ts";
import { annotateBlocks, expandSections, type BlockNote, type SectionKind } from "./sections.ts";
import type { SkillCounting, SkillOverride } from "./skills.ts";
import { detectWorkdayStep, type WorkdayStep } from "./workday.ts";

export interface FillPageOptions {
  profile: Profile;
  extras: GivenAnswer[];
  llm: LlmClient | null;
  cv?: CvFile | null;
  today?: Date;
  /** Per-skill years: what counts, and numbers the candidate set themselves. */
  skills?: { counting?: SkillCounting; overrides?: SkillOverride[] };
}

export interface FillPageReport {
  filled: string[];
  skipped: FillResult["skipped"];
  /** Fields the page changed when another one was filled. */
  changed: FillResult["changed"];
  /** What was filled, what to check, what still needs the candidate. */
  items: ReviewItem[];
  fieldCount: number;
  ruleCount: number;
  llmCount: number;
  /** Work Experience / Education blocks added so every profile entry has one. */
  added: Record<SectionKind, number>;
  /** Blocks beyond the profile's entries, left in place and flagged for the candidate. */
  extraBlocks: BlockNote[];
  /** Workday: the application step on screen. */
  step: WorkdayStep | null;
  error?: string;
}

/**
 * Fields worth sending to the model: blank, not file inputs, not already answered by a rule.
 * Inside experience/education blocks, pre-filled values are sent too: they usually come from the
 * site's own CV parser and are often wrong. Blocks beyond the profile's entries are left alone.
 */
function needsLlm(f: FieldDescriptor, ruled: Set<string>): boolean {
  if (ruled.has(f.id) || f.kind === "file" || isLegalStatement(f)) return false;
  if (!canBeAsked(f)) return false;
  if (f.block) return !f.block.extra;
  return !f.currentValue;
}

const loose = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, " ").trim();

/** True when an answer would leave a pre-filled field as it is (no write, no "replaced" flag). */
export function sameAsCurrent(f: FieldDescriptor, raw: Assignment["value"]): boolean {
  if (!f.currentValue || Array.isArray(raw)) return false;
  const value = String(raw);
  if (f.kind === "checkbox") return (f.currentValue === "true") === (value === "true");
  const current = [f.currentValue, ...(f.options ?? []).filter((o) => o.value === f.currentValue).map((o) => o.label)];
  return current.some((c) => loose(c) === loose(value));
}

const canonicalUrl = (v: string) =>
  v.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/+$/, "");
const looksLikeUrl = (v: string) => /^(https?:\/\/)?(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(v.trim()) && !v.includes("@");

/**
 * A link belongs in one field: when the model suggests a URL that another field on the page
 * already receives (e.g. GitHub repeated into "Other website"), drop the later LLM suggestion.
 * Rule matches come first in the list, so specific fields win over generic ones.
 */
export function dedupeLinks(assignments: Assignment[]): Assignment[] {
  const seen = new Set<string>();
  return assignments.filter((a) => {
    if (typeof a.value !== "string" || !looksLikeUrl(a.value)) return true;
    const key = canonicalUrl(a.value);
    if (seen.has(key) && a.source === "llm") return false;
    seen.add(key);
    return true;
  });
}

export async function fillPage(doc: Document, opts: FillPageOptions): Promise<FillPageReport> {
  // Filling focuses each field; the suggestion watcher must not react to that.
  doc.documentElement.setAttribute(FILLING_ATTR, "");
  let run: ChoiceRun | null = null;
  try {
    run = startRun(doc);
    return await fill(doc, opts, run);
  } finally {
    run?.end();
    doc.documentElement.removeAttribute(FILLING_ATTR);
  }
}

async function fill(doc: Document, opts: FillPageOptions, run: ChoiceRun): Promise<FillPageReport> {
  clearSession(); // a new fill replaces the previous one's outlines and undo state
  // Pass 1: make room for every role and school (Workday shows one block, or none, plus "Add").
  const added = await expandSections(doc, opts.profile);
  // Pass 2: describe and fill what is on the page now.
  const fields = extractFields(doc);
  const extraBlocks = annotateBlocks(doc, fields, opts.profile);
  // Custom dropdowns hide their options until opened: read them so the model can pick one.
  for (const f of fields) {
    if (f.kind !== "combobox" || f.completeness === "complete" || !f.widget?.autoChoose || (f.currentValue && !f.block)) continue;
    const el = findElements(doc, f.id)[0];
    if (!el) continue;
    const { options, completeness, reason } = await readOptions(run, el);
    f.completeness = completeness;
    if (!canBeAsked(f)) f.unread = reason ?? TOO_LONG;
    if (options.length) f.options = options;
  }
  // Rules know the candidate, not which role a block is about: blocks go to the model.
  const ruleAssignments = matchByRules(fields.filter((f) => !f.block), opts.profile);
  const ruled = new Set(ruleAssignments.map((a) => a.fieldId));
  const pending = fields.filter((f) => needsLlm(f, ruled));

  const answers = promptAnswers(opts.extras);
  let llmAssignments: Assignment[] = [];
  let error: string | undefined;
  if (opts.llm && pending.length) {
    try {
      const req = buildMatchRequest(pending, opts.profile, answers, opts.today, doc.title, opts.skills, postingText(doc, 1500));
      llmAssignments = responseToAssignments(pending, await opts.llm.matchFields(req), opts.profile, { answers, job: jobPlace(doc) });
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
  }

  const byId = new Map(fields.map((f) => [f.id, f]));
  const assignments = dedupeLinks([...ruleAssignments, ...llmAssignments]).filter((a) => !sameAsCurrent(byId.get(a.fieldId)!, a.value) && !isLegalStatement(byId.get(a.fieldId)!));
  const result = await applyAssignments(doc, fields, assignments, opts.cv, undefined, run);
  const items = buildReview(fields, assignments, result, extraBlocks, answers);
  startSession(doc, fields, result, items);
  return {
    filled: result.filled,
    skipped: result.skipped,
    changed: result.changed,
    items,
    fieldCount: fields.length,
    ruleCount: ruleAssignments.length,
    llmCount: llmAssignments.length,
    added,
    extraBlocks,
    step: detectWorkdayStep(doc),
    error,
  };
}
