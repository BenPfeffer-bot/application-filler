import { describe, expect, it } from "vitest";
import { scriptMatches, suggestStatus, toggleSuggest, type SiteLists } from "../src/core/sites.ts";

const none: SiteLists = { enabledSites: [], disabledSites: [] };

describe("suggestStatus", () => {
  it("is on by default on applicant tracking systems", () => {
    expect(suggestStatus("https://job-boards.greenhouse.io/acme/jobs/1", none)).toBe("ats");
    expect(suggestStatus("https://acme.wd5.myworkdayjobs.com/en-US/careers", none)).toBe("ats");
  });

  it("is off on other sites until turned on", () => {
    expect(suggestStatus("https://careers.acme.com/apply", none)).toBe("off");
    expect(suggestStatus("https://careers.acme.com/apply", { enabledSites: ["acme.com"], disabledSites: [] })).toBe("on");
    expect(suggestStatus("https://jobs.acme.com/x", { enabledSites: ["acme.com"], disabledSites: [] })).toBe("on");
  });

  it("is off on a site the candidate turned off, ATS included", () => {
    expect(suggestStatus("https://jobs.lever.co/acme/1/apply", { enabledSites: [], disabledSites: ["lever.co"] })).toBe("disabled");
  });

  it("never runs on non-web pages", () => {
    expect(suggestStatus("chrome://extensions", none)).toBe("off");
    expect(suggestStatus("not a url", none)).toBe("off");
  });
});

describe("toggleSuggest", () => {
  it("turns an ATS off and on again without listing it as enabled", () => {
    const off = toggleSuggest(none, "https://jobs.lever.co/acme", false);
    expect(off).toEqual({ enabledSites: [], disabledSites: ["lever.co"] });
    expect(toggleSuggest(off, "https://jobs.lever.co/acme", true)).toEqual(none);
  });

  it("turns another site on and off by its registrable domain", () => {
    const on = toggleSuggest(none, "https://careers.acme.co.uk/apply", true);
    expect(on).toEqual({ enabledSites: ["acme.co.uk"], disabledSites: [] });
    expect(toggleSuggest(on, "https://careers.acme.co.uk/apply", false)).toEqual(none);
  });
});

describe("scriptMatches", () => {
  it("covers ATS hosts and enabled sites, and excludes disabled ones", () => {
    const m = scriptMatches({ enabledSites: ["acme.com"], disabledSites: ["lever.co"] });
    expect(m.matches).toContain("https://*.greenhouse.io/*");
    expect(m.matches).toContain("*://acme.com/*");
    expect(m.matches).toContain("*://*.acme.com/*");
    expect(m.excludeMatches).toEqual(["*://lever.co/*", "*://*.lever.co/*"]);
  });
});
