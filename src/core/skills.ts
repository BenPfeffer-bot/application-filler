/**
 * Years of experience per skill, worked out locally from the CV: a skill's years are the months of
 * the roles whose title or description name it, with overlaps merged. Honest by construction:
 * months are counted end-minus-start and years are rounded down; the candidate can override.
 */
import { mergedMonths, monthIndex, type Profile } from "./profile.ts";

/** Names that mean the same skill. Matching is on any of them. */
const ALIASES: string[][] = [
  ["JavaScript", "JS", "ECMAScript"],
  ["TypeScript", "TS"],
  ["PostgreSQL", "Postgres"],
  ["Kubernetes", "K8s"],
  ["Go", "Golang"],
  ["Node.js", "Node", "NodeJS"],
  ["C#", "CSharp"],
  ["C++", "CPP"],
  ["AWS", "Amazon Web Services"],
  ["GCP", "Google Cloud"],
  ["Machine learning", "ML"],
  ["Microsoft Excel", "Excel"],
  ["React", "React.js", "ReactJS"],
];

export interface SkillCounting {
  /** Count internships like any other role (default true). */
  internships: boolean;
  /** Count project date ranges as experience (default false: listed as evidence only). */
  projects: boolean;
}

export const DEFAULT_COUNTING: SkillCounting = { internships: true, projects: false };

export interface SkillOverride {
  skill: string;
  years: number;
}

export interface SkillEvidence {
  /** Whole years, rounded down. */
  years: number;
  months: number;
  /** "Backend Engineer at Parcelwise (2018-07 to 2021-03)". */
  roles: string[];
  projects: string[];
  /** The candidate set this number in settings. */
  override?: boolean;
}

const norm = (s: string) => s.trim().toLowerCase();

export function skillTerms(skill: string): string[] {
  const group = ALIASES.find((g) => g.some((a) => norm(a) === norm(skill)));
  return group ?? [skill.trim()];
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Does `text` name the skill? Short names (Go, R, C) must match their capitalisation, so "go" the verb doesn't count. */
export function mentions(text: string, skill: string): boolean {
  return skillTerms(skill).some((term) => {
    const short = term.replace(/[^a-z0-9]/gi, "").length <= 2;
    // "&" joins acronyms ("R&D", "AT&T"): a letter inside one isn't the skill.
    const re = new RegExp(`(?<![A-Za-z0-9+#.&])${escape(term)}(?![A-Za-z0-9+#&])`, short ? "" : "i");
    return re.test(text) || (short && new RegExp(`(?<![A-Za-z0-9+#.&])${escape(term.toUpperCase())}(?![A-Za-z0-9+#&])`).test(text));
  });
}

function range(start: string | null, end: string | null, current: boolean, today: Date): [number, number] | null {
  const s = monthIndex(start);
  if (s === null) return null;
  const e = current || !end ? today.getFullYear() * 12 + today.getMonth() : monthIndex(end);
  return e === null || e < s ? null : [s, e];
}

export function evidenceFor(p: Profile, skill: string, today = new Date(), counting: SkillCounting = DEFAULT_COUNTING): SkillEvidence {
  const ranges: Array<[number, number]> = [];
  const roles: string[] = [];
  for (const e of p.experience) {
    if (e.type === "internship" && !counting.internships) continue;
    if (!mentions(`${e.title ?? ""}\n${e.description ?? ""}`, skill)) continue;
    const r = range(e.startDate, e.endDate, e.current, today);
    roles.push(`${e.title ?? "Role"}${e.company ? ` at ${e.company}` : ""} (${e.startDate ?? "?"} to ${e.current ? "now" : (e.endDate ?? "?")})`);
    if (r) ranges.push(r);
  }
  const projects: string[] = [];
  for (const pr of p.projects ?? []) {
    if (!(pr.technologies.some((t) => skillTerms(skill).some((a) => norm(a) === norm(t))) || mentions(`${pr.name}\n${pr.description ?? ""}`, skill))) continue;
    projects.push(pr.name);
    const r = counting.projects ? range(pr.startDate, pr.endDate, false, today) : null;
    if (r) ranges.push(r);
  }
  const months = mergedMonths(ranges);
  return { years: Math.floor(months / 12), months, roles, projects };
}

/** Skills a form asks about in "years" questions ("How many years of experience do you have with Python?"). */
export function skillsAskedIn(labels: string[]): string[] {
  const out: string[] = [];
  const TOTAL = /\b(work|professional|total|overall|relevant|industry|management|leadership|experience)\b/i;
  for (const raw of labels) {
    const label = raw.replace(/\s+/g, " ").trim();
    if (!/\b(years?|yrs)\b/i.test(label)) continue;
    const m =
      /.*\b(?:with|in|using)\s+(.+?)\s*\??$/i.exec(label) ?? // "...do you have with Python?" (the last "with")
      /\byears? of (.+?) experience\b/i.exec(label) ?? // "Years of SQL experience"
      /^(.+?)\s*\(?\b(?:years?|yrs)\b\)?\s*:?$/i.exec(label); // "Figma (years)", "Kubernetes years"
    if (!m) continue;
    const name = m[1]
      .replace(/\(([^)]*)\)/g, " ")
      .replace(/\s+experience\s*$/i, "")
      .replace(/\b(do you have|have you|you have)\b.*$/i, "")
      .trim();
    if (!name || name.split(/\s+/).length > 4 || TOTAL.test(name)) continue;
    if (!out.some((o) => norm(o) === norm(name))) out.push(name);
  }
  return out;
}

/**
 * The table the model answers from: every skill on the CV and every skill the form asks about.
 * Overrides from settings replace the computed number.
 */
export function skillYearsTable(
  p: Profile,
  asked: string[] = [],
  today = new Date(),
  counting: SkillCounting = DEFAULT_COUNTING,
  overrides: SkillOverride[] = [],
): Record<string, SkillEvidence> {
  const names: string[] = [];
  for (const s of [...p.skills, ...(p.projects ?? []).flatMap((x) => x.technologies), ...asked, ...overrides.map((o) => o.skill)])
    if (s.trim() && !names.some((n) => skillTerms(n).some((t) => norm(t) === norm(s)))) names.push(s.trim());
  const table: Record<string, SkillEvidence> = {};
  for (const name of names) {
    const ev = evidenceFor(p, name, today, counting);
    const o = overrides.find((x) => skillTerms(name).some((t) => norm(t) === norm(x.skill)));
    table[name] = o ? { ...ev, years: o.years, override: true } : ev;
  }
  return table;
}
