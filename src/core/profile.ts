import { z } from "zod";

/**
 * Structured candidate profile extracted from a CV.
 * Every scalar is nullable: the parser must leave a field null rather than guess.
 * Dates use "YYYY-MM" (or "YYYY" when the month is unknown).
 */
export const ExperienceSchema = z.object({
  title: z.string().nullable(),
  company: z.string().nullable(),
  location: z.string().nullable(),
  startDate: z.string().nullable(),
  endDate: z.string().nullable(),
  current: z.boolean(),
  /** Internships count as work experience; volunteering and freelance are told apart for forms that ask. */
  type: z.enum(["job", "internship", "volunteer", "freelance"]),
  description: z.string().nullable(),
});

export const EducationSchema = z.object({
  school: z.string().nullable(),
  degree: z.string().nullable(),
  degreeLevel: z
    .enum(["High school", "Associate", "Bachelor", "Master", "Doctorate", "Certificate", "Other"])
    .nullable(),
  field: z.string().nullable(),
  minor: z.string().nullable(),
  /** "in progress": still studying, and endDate is the expected graduation date. */
  status: z.enum(["completed", "in progress"]).nullable(),
  startDate: z.string().nullable(),
  endDate: z.string().nullable(),
  /** GPA or final grade as written ("3.6", "1.7", "First Class"); scale only when the CV states it ("4.0"). */
  gpa: z.object({ value: z.string(), scale: z.string().nullable() }).nullable(),
  honors: z.array(z.string()),
  relevantCoursework: z.array(z.string()),
});

export const ProjectSchema = z.object({
  name: z.string(),
  role: z.string().nullable(),
  startDate: z.string().nullable(),
  endDate: z.string().nullable(),
  technologies: z.array(z.string()),
  url: z.string().nullable(),
  description: z.string().nullable(),
});

/** Clubs, societies, student government, volunteering roles that aren't jobs. */
export const ActivitySchema = z.object({
  organization: z.string(),
  role: z.string().nullable(),
  startDate: z.string().nullable(),
  endDate: z.string().nullable(),
  description: z.string().nullable(),
});

export const ProfileSchema = z.object({
  firstName: z.string().nullable(),
  middleName: z.string().nullable(),
  lastName: z.string().nullable(),
  fullName: z.string().nullable(),
  headline: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  location: z.object({
    addressLine: z.string().nullable(),
    city: z.string().nullable(),
    region: z.string().nullable(),
    postalCode: z.string().nullable(),
    country: z.string().nullable(),
  }),
  links: z.object({
    linkedin: z.string().nullable(),
    github: z.string().nullable(),
    portfolio: z.string().nullable(),
    other: z.array(z.string()),
  }),
  summary: z.string().nullable(),
  experience: z.array(ExperienceSchema),
  education: z.array(EducationSchema),
  projects: z.array(ProjectSchema),
  activities: z.array(ActivitySchema),
  skills: z.array(z.string()),
  languages: z.array(z.object({ language: z.string(), proficiency: z.string().nullable() })),
  certifications: z.array(z.string()),
});

export type Profile = z.infer<typeof ProfileSchema>;
export type Experience = z.infer<typeof ExperienceSchema>;
export type Education = z.infer<typeof EducationSchema>;
export type Project = z.infer<typeof ProjectSchema>;
export type Activity = z.infer<typeof ActivitySchema>;

/** User-provided answers that a CV never contains (work authorization, salary, notice period...). */
export interface Extra {
  label: string;
  value: string;
}

export function emptyProfile(): Profile {
  return {
    firstName: null,
    middleName: null,
    lastName: null,
    fullName: null,
    headline: null,
    email: null,
    phone: null,
    location: { addressLine: null, city: null, region: null, postalCode: null, country: null },
    links: { linkedin: null, github: null, portfolio: null, other: [] },
    summary: null,
    experience: [],
    education: [],
    projects: [],
    activities: [],
    skills: [],
    languages: [],
    certifications: [],
  };
}

type Loose = Record<string, unknown>;
const list = (v: unknown): Loose[] => (Array.isArray(v) ? (v as Loose[]) : []);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);

/**
 * Bring a profile saved by an earlier version up to the current schema: new fields start empty,
 * v0.1's free-text `grade` becomes `gpa`. Unknown shapes fall back to an empty profile field.
 */
export function migrateProfile(raw: unknown): Profile {
  const p = { ...emptyProfile(), ...(raw && typeof raw === "object" ? (raw as Loose) : {}) } as Loose;
  const experience = list(p.experience).map((e) => ({
    title: str(e.title),
    company: str(e.company),
    location: str(e.location),
    startDate: str(e.startDate),
    endDate: str(e.endDate),
    current: e.current === true,
    type: (["job", "internship", "volunteer", "freelance"].includes(e.type as string) ? e.type : /\bintern(ship)?\b/i.test(String(e.title ?? "")) ? "internship" : "job") as Profile["experience"][number]["type"],
    description: str(e.description),
  }));
  const education = list(p.education).map((e) => {
    const gpa = e.gpa && typeof e.gpa === "object" ? (e.gpa as Loose) : null;
    const grade = str(e.grade);
    return {
      school: str(e.school),
      degree: str(e.degree),
      degreeLevel: (e.degreeLevel ?? null) as Profile["education"][number]["degreeLevel"],
      field: str(e.field),
      minor: str(e.minor),
      status: (e.status === "completed" || e.status === "in progress" ? e.status : null) as Profile["education"][number]["status"],
      startDate: str(e.startDate),
      endDate: str(e.endDate),
      gpa: gpa && str(gpa.value) ? { value: String(gpa.value), scale: str(gpa.scale) } : grade ? { value: grade, scale: null } : null,
      honors: strs(e.honors),
      relevantCoursework: strs(e.relevantCoursework),
    };
  });
  const projects = list(p.projects)
    .filter((x) => str(x.name))
    .map((x) => ({ name: String(x.name), role: str(x.role), startDate: str(x.startDate), endDate: str(x.endDate), technologies: strs(x.technologies), url: str(x.url), description: str(x.description) }));
  const activities = list(p.activities)
    .filter((x) => str(x.organization))
    .map((x) => ({ organization: String(x.organization), role: str(x.role), startDate: str(x.startDate), endDate: str(x.endDate), description: str(x.description) }));
  return { ...(p as unknown as Profile), experience, education, projects, activities, skills: strs(p.skills), certifications: strs(p.certifications) };
}

/** Year-month as a comparable number; "2027" counts as the end of that year. */
function monthKey(d: string, endOfYear: boolean): number | null {
  const m = /^(\d{4})(?:-(\d{1,2}))?/.exec(d);
  if (!m) return null;
  return Number(m[1]) * 12 + (m[2] ? Number(m[2]) - 1 : endOfYear ? 11 : 0);
}

/** Enrollment facts that forms ask about directly ("Are you currently enrolled?", "Expected graduation"). */
export function studyFacts(p: Profile, today = new Date()): { currentlyEnrolled: boolean; graduationDate: string | null; graduationExpected: boolean } {
  const now = today.getFullYear() * 12 + today.getMonth();
  const studying = p.education.find((e) => e.status === "in progress" || (e.endDate !== null && (monthKey(e.endDate, true) ?? -1) > now && e.status !== "completed"));
  const latest = studying ?? p.education.find((e) => e.endDate);
  return { currentlyEnrolled: Boolean(studying), graduationDate: latest?.endDate ?? null, graduationExpected: Boolean(studying) };
}

/** "never" keeps the GPA out of everything sent to Claude, so no form gets it. */
export function withGpaPolicy(p: Profile, policy: "share" | "never"): Profile {
  return policy === "never" ? { ...p, education: p.education.map((e) => ({ ...e, gpa: null })) } : p;
}

/** Full name from parts when the CV only gave parts (or vice versa). */
export function displayName(p: Profile): string | null {
  if (p.fullName) return p.fullName;
  const parts = [p.firstName, p.lastName].filter(Boolean);
  return parts.length ? parts.join(" ") : null;
}

/** Whole years of professional experience (rounded down, never overstated), from experience date ranges with overlaps merged. */
export function yearsOfExperience(p: Profile, today = new Date()): number | null {
  const ranges: Array<[number, number]> = [];
  for (const e of p.experience) {
    const s = monthIndex(e.startDate);
    if (s === null) continue;
    const end = e.current || !e.endDate ? today.getFullYear() * 12 + today.getMonth() : monthIndex(e.endDate);
    if (end === null || end < s) continue;
    ranges.push([s, end]);
  }
  if (!ranges.length) return null;
  return Math.floor(mergedMonths(ranges) / 12);
}

/** Months covered by a set of [start, end] month ranges, overlaps counted once. */
export function mergedMonths(input: Array<[number, number]>): number {
  if (!input.length) return 0;
  const ranges = [...input].sort((a, b) => a[0] - b[0]);
  let total = 0;
  let [cs, ce] = ranges[0];
  for (const [s, e] of ranges.slice(1)) {
    if (s <= ce) ce = Math.max(ce, e);
    else {
      total += ce - cs;
      [cs, ce] = [s, e];
    }
  }
  return total + ce - cs;
}

export function monthIndex(d: string | null | undefined): number | null {
  if (!d) return null;
  const m = /^(\d{4})(?:-(\d{1,2}))?/.exec(d.trim());
  if (!m) return null;
  return Number(m[1]) * 12 + (m[2] ? Number(m[2]) - 1 : 0);
}
