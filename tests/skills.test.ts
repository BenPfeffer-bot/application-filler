import { describe, expect, it } from "vitest";
import { migrateProfile, type Profile } from "../src/core/profile.ts";
import { evidenceFor, mentions, skillsAskedIn, skillYearsTable } from "../src/core/skills.ts";

const today = new Date("2026-11-21");
const role = (title: string, startDate: string, endDate: string | null, description: string, type = "job") => ({
  title,
  company: "Acme",
  location: null,
  startDate,
  endDate,
  current: endDate === null,
  type,
  description,
});

function profile(roles: ReturnType<typeof role>[], extra: Partial<Profile> = {}): Profile {
  return migrateProfile({ experience: roles, skills: ["Python", "SQL", "Kubernetes"], ...extra });
}

describe("per-skill years", () => {
  it("merges overlapping roles that both use the skill", () => {
    const p = profile([role("Analyst", "2020-01", "2023-01", "SQL reports"), role("Consultant", "2022-01", "2024-01", "Wrote SQL")]);
    expect(evidenceFor(p, "SQL", today)).toMatchObject({ months: 48, years: 4 });
  });

  it("counts both ranges of a skill used in two roles, without the gap between them", () => {
    const p = profile([
      role("Engineer", "2023-01", "2024-07", "Python services"),
      role("Marketing analyst", "2020-01", "2021-01", "Campaign data in Excel"),
      role("Intern", "2018-06", "2019-06", "Python scripts", "internship"),
    ]);
    expect(evidenceFor(p, "Python", today)).toMatchObject({ months: 30, years: 2 }); // 18 + 12, not 2018 → 2024
  });

  it("gives 0 with no evidence, even for a skill listed on the CV", () => {
    const p = profile([role("Engineer", "2020-01", null, "Python services")]);
    expect(evidenceFor(p, "Kubernetes", today)).toEqual({ years: 0, months: 0, roles: [], projects: [] });
  });

  it("rounds down", () => {
    const p = profile([role("Analyst", "2024-01", "2025-12", "SQL")]);
    expect(evidenceFor(p, "SQL", today).years).toBe(1); // 23 months
  });

  it("counts a current role up to today", () => {
    const p = profile([role("Engineer", "2021-04", null, "Go and PostgreSQL")]);
    expect(evidenceFor(p, "Go", today).months).toBe(67);
  });

  it("can leave internships out", () => {
    const p = profile([role("Intern", "2018-06", "2019-06", "Python", "internship")]);
    expect(evidenceFor(p, "Python", today, { internships: false, projects: false }).months).toBe(0);
  });

  it("lists projects as evidence but only counts their time when asked to", () => {
    const p = profile([], {
      projects: [{ name: "Tracker", role: null, startDate: "2025-01", endDate: "2025-07", technologies: ["React"], url: null, description: null }],
    } as Partial<Profile>);
    expect(evidenceFor(p, "React", today)).toMatchObject({ months: 0, projects: ["Tracker"] });
    expect(evidenceFor(p, "React", today, { internships: true, projects: true }).months).toBe(6);
  });
});

describe("skill names", () => {
  it("matches aliases", () => {
    expect(mentions("Built the ledger in Golang", "Go")).toBe(true);
    expect(mentions("Ran Postgres in production", "PostgreSQL")).toBe(true);
    expect(mentions("Deployed on k8s", "Kubernetes")).toBe(true);
  });

  it("doesn't take ordinary words for short skill names", () => {
    expect(mentions("Owned the go-to-market plan and let teams go faster", "Go")).toBe(false);
    expect(mentions("forecasting prototype in R, and more", "R")).toBe(true);
    expect(mentions("Rewrote services", "R")).toBe(false);
  });

  it("finds the skills a form asks about", () => {
    expect(
      skillsAskedIn([
        "How many years of experience do you have with Python?",
        "Years of SQL experience",
        "Figma (years)",
        "Kubernetes years",
        "How many years of work experience do you have with Go (Golang)?",
        "Total years of professional experience",
        "First name",
      ]),
    ).toEqual(["Python", "SQL", "Figma", "Kubernetes", "Go"]);
  });

  it("builds one table with overrides winning", () => {
    const p = profile([role("Engineer", "2020-01", null, "Python services")]);
    const t = skillYearsTable(p, ["Golang", "python"], today, undefined, [{ skill: "Kubernetes", years: 2 }]);
    expect(Object.keys(t)).toEqual(["Python", "SQL", "Kubernetes", "Golang"]);
    expect(t.Kubernetes).toMatchObject({ years: 2, override: true });
    expect(t.Python.years).toBe(6);
  });
});
