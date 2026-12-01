import { describe, expect, it } from "vitest";
import { buildMatchRequest } from "../src/core/llmMatcher.ts";
import { emptyProfile, migrateProfile, ProfileSchema, studyFacts, withGpaPolicy } from "../src/core/profile.ts";

/** A profile as v0.1 stored it: no projects/activities, free-text `grade`, no experience type. */
const v01 = {
  ...emptyProfile(),
  firstName: "Sam",
  experience: [{ title: "Data Intern", company: "Acme", location: null, startDate: "2026-05", endDate: "2026-08", current: false, description: null }],
  education: [{ school: "State U", degree: "BSc", degreeLevel: "Bachelor", field: "CS", startDate: "2023", endDate: "2027-05", grade: "3.6/4.0" }],
} as Record<string, unknown>;
delete v01.projects;
delete v01.activities;

describe("profile migration", () => {
  it("upgrades a v0.1 profile to the current schema", () => {
    const p = migrateProfile(v01);
    expect(() => ProfileSchema.parse(p)).not.toThrow();
    expect(p.projects).toEqual([]);
    expect(p.activities).toEqual([]);
    expect(p.experience[0].type).toBe("internship");
    expect(p.education[0]).toMatchObject({ gpa: { value: "3.6/4.0", scale: null }, minor: null, status: null, honors: [], relevantCoursework: [] });
  });

  it("leaves a current profile unchanged", () => {
    const p = migrateProfile(v01);
    expect(migrateProfile(JSON.parse(JSON.stringify(p)))).toEqual(p);
  });

  it("survives junk", () => {
    expect(() => ProfileSchema.parse(migrateProfile(null))).not.toThrow();
    expect(() => ProfileSchema.parse(migrateProfile({ experience: "nope", projects: [{ name: 3 }] }))).not.toThrow();
  });
});

describe("study facts", () => {
  const today = new Date("2026-11-21");
  it("knows a student is enrolled and when they expect to graduate", () => {
    const p = migrateProfile({ ...v01, education: [{ ...(v01.education as object[])[0], status: "in progress" }] });
    expect(studyFacts(p, today)).toEqual({ currentlyEnrolled: true, graduationDate: "2027-05", graduationExpected: true });
  });
  it("treats a future end date as still studying unless marked completed", () => {
    expect(studyFacts(migrateProfile(v01), today).currentlyEnrolled).toBe(true);
    const done = migrateProfile({ ...v01, education: [{ ...(v01.education as object[])[0], endDate: "2020-06" }] });
    expect(studyFacts(done, today)).toEqual({ currentlyEnrolled: false, graduationDate: "2020-06", graduationExpected: false });
  });
  it("puts the facts in front of the model", () => {
    const req = buildMatchRequest([], migrateProfile(v01), [], today);
    expect(req.user).toContain('"currentlyEnrolled":true');
  });
});

describe("GPA policy", () => {
  it("never sends the GPA when the candidate chose not to share it", () => {
    const p = migrateProfile(v01);
    expect(withGpaPolicy(p, "never").education[0].gpa).toBeNull();
    expect(withGpaPolicy(p, "share").education[0].gpa).not.toBeNull();
    expect(buildMatchRequest([], withGpaPolicy(p, "never"), []).user).not.toContain("3.6");
  });
});
