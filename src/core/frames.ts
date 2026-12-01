/**
 * Decides which frames of a tab may receive the candidate's data. Only the top frame,
 * frames on the same site, and frames served by known applicant-tracking systems qualify;
 * third-party widgets (ads, chat, analytics) never get the profile or the CV.
 */

export const ATS_DOMAINS = [
  "greenhouse.io",
  "lever.co",
  "myworkdayjobs.com",
  "myworkdaysite.com",
  "ashbyhq.com",
  "smartrecruiters.com",
  "icims.com",
  "jobvite.com",
  "workable.com",
  "bamboohr.com",
  "recruitee.com",
  "teamtailor.com",
  "personio.de",
  "personio.com",
  "breezy.hr",
  "jazzhr.com",
  "applytojob.com",
  "successfactors.com",
  "successfactors.eu",
  "taleo.net",
  "rippling.com",
  "pinpointhq.com",
  "dover.com",
  "comeet.com",
];

const SECOND_LEVEL = new Set(["co", "com", "org", "net", "ac", "gov", "edu", "ltd", "plc"]);

/**
 * Hosting services where unrelated people each get a subdomain (a subset of the Public Suffix
 * List's private section): "a.github.io" and "b.github.io" are different sites.
 */
export const SHARED_SUFFIXES = [
  "github.io", "gitlab.io", "herokuapp.com", "vercel.app", "netlify.app", "pages.dev", "workers.dev",
  "web.app", "firebaseapp.com", "appspot.com", "azurewebsites.net", "azurestaticapps.net", "cloudfront.net",
  "s3.amazonaws.com", "amazonaws.com", "r2.dev", "blogspot.com", "wordpress.com", "wixsite.com",
  "squarespace.com", "myshopify.com", "webflow.io", "framer.website", "framer.app", "notion.site",
  "onrender.com", "fly.dev", "glitch.me", "replit.app", "repl.co", "translate.goog", "ngrok.io", "ngrok-free.app",
  "carrd.co", "super.site", "softr.app", "bubbleapps.io",
];

/** Approximate registrable domain ("site"): good enough to tell first-party from third-party frames. */
export function siteOf(hostname: string): string {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (/^[\d.]+$/.test(host) || host.includes(":") || !host.includes(".")) return host;
  const shared = SHARED_SUFFIXES.find((x) => host === x || host.endsWith("." + x));
  if (shared) return host === shared ? host : `${host.slice(0, -shared.length - 1).split(".").pop()}.${shared}`;
  const parts = host.split(".");
  const n = parts.length;
  if (n >= 3 && parts[n - 1].length === 2 && SECOND_LEVEL.has(parts[n - 2])) return parts.slice(-3).join(".");
  return parts.slice(-2).join(".");
}

function hostOf(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:" ? u.hostname : null;
  } catch {
    return null;
  }
}

/**
 * Oracle Cloud hosts every Oracle customer's services, not just recruiting: only its Fusion
 * applications hosts (where Oracle Recruiting runs, "<tenant>.fa.<region>.oraclecloud.com") count.
 */
const ORACLE_RECRUITING = /(^|\.)fa\.[a-z0-9-]+\.oraclecloud\.com$|^[a-z0-9-]+\.fa\.ocs\.oraclecloud\.com$/;

export function isAtsHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return ATS_DOMAINS.some((d) => h === d || h.endsWith("." + d)) || ORACLE_RECRUITING.test(h);
}

/**
 * Host access per applicant tracking system, asked for at a click (never at install). Domains
 * that only do recruiting are asked for whole. HR suites, where the same domain also serves
 * payroll and employee records, are narrowed to their recruiting hosts when a match pattern can
 * name them (`hosts`); when it can't (`hosts: "tab"`), only the host of the tab the candidate is
 * on is asked for, and the field list runs only on their careers paths (`paths`).
 */
export interface AtsAccess {
  domain: string;
  hosts: string[] | "tab";
  paths?: string[];
}

const whole = (d: string): AtsAccess => ({ domain: d, hosts: [`https://${d}/*`, `https://*.${d}/*`] });
export const ATS_ACCESS: AtsAccess[] = [
  ...["greenhouse.io", "lever.co", "myworkdayjobs.com", "myworkdaysite.com", "ashbyhq.com", "smartrecruiters.com", "jobvite.com", "recruitee.com", "teamtailor.com", "breezy.hr", "jazzhr.com", "applytojob.com", "taleo.net", "pinpointhq.com", "comeet.com"].map(whole),
  { domain: "rippling.com", hosts: ["https://ats.rippling.com/*"] },
  { domain: "personio.de", hosts: ["https://*.jobs.personio.de/*"] },
  { domain: "personio.com", hosts: ["https://*.jobs.personio.com/*"] },
  { domain: "workable.com", hosts: ["https://apply.workable.com/*", "https://jobs.workable.com/*"] },
  { domain: "dover.com", hosts: ["https://app.dover.com/*"] },
  { domain: "bamboohr.com", hosts: "tab", paths: ["/careers*", "/jobs*"] },
  // iCIMS also serves onboarding on the same tenant hosts; no careers path is known from the fixtures, so the whole granted host.
  { domain: "icims.com", hosts: "tab" },
  { domain: "successfactors.com", hosts: "tab", paths: ["/career*"] },
  { domain: "successfactors.eu", hosts: "tab", paths: ["/career*"] },
];

/** The host part of a match pattern ("*.greenhouse.io"), or null. */
export function patternHost(pattern: string): string | null {
  return /^(?:\*|https?):\/\/([^/]+)\//.exec(pattern)?.[1] ?? null;
}

/** Whether a match pattern's host covers `host`. */
export function patternCovers(pattern: string, host: string): boolean {
  const ph = patternHost(pattern);
  if (!ph) return false;
  const h = host.toLowerCase();
  return ph.startsWith("*.") ? h === ph.slice(2) || h.endsWith(ph.slice(1)) : h === ph;
}

/** The access rule for a host on an applicant tracking system, if it is on one. */
export function atsAccessOf(hostname: string): AtsAccess | null {
  const h = hostname.toLowerCase();
  return ATS_ACCESS.find((a) => h === a.domain || h.endsWith("." + a.domain)) ?? null;
}

/** Every ATS host pattern asked for whole on Fill (their frames are often embedded in a careers page). */
export const ATS_HOSTS: string[] = ATS_ACCESS.flatMap((a) => (a.hosts === "tab" ? [] : a.hosts));

/**
 * The access that covers the page's own site, as narrow as its domain allows: an ATS's recruiting
 * hosts; the tab's host alone on an HR suite or Oracle Cloud; elsewhere the site and its subdomains.
 */
export function accessFor(tabUrl: string): string[] {
  const host = hostOf(tabUrl);
  if (!host) return [];
  const ats = atsAccessOf(host);
  if (ats && ats.hosts !== "tab" && ats.hosts.some((p) => patternCovers(p, host))) return ats.hosts;
  if (ats || /(^|\.)oraclecloud\.com$/.test(host.toLowerCase())) return [`https://${host.toLowerCase()}/*`];
  const site = siteOf(host);
  return /^[\d.]+$/.test(site) || !site.includes(".") ? [`*://${site}/*`] : [`*://${site}/*`, `*://*.${site}/*`];
}

/**
 * Site access a Fill on this page needs: the page's own site (for same-site application frames)
 * and the recruiting hosts that are often embedded. Asked for when the candidate clicks Fill,
 * instead of access to every website.
 */
export function originsToRequest(tabUrl: string): string[] {
  return [...new Set([...accessFor(tabUrl), ...ATS_HOSTS])];
}

export interface FrameInfo {
  frameId: number;
  url: string;
}

export function approvedFrames(topUrl: string, frames: FrameInfo[]): number[] {
  const topHost = hostOf(topUrl);
  return frames
    .filter((f) => {
      if (f.frameId === 0) return true;
      const h = hostOf(f.url);
      if (!h) return false;
      return (topHost !== null && siteOf(h) === siteOf(topHost)) || isAtsHost(h);
    })
    .map((f) => f.frameId);
}
