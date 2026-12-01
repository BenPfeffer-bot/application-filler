/**
 * Where suggestions on focus run on their own: known applicant tracking systems by default,
 * plus sites the candidate turned on in the popup, minus sites they turned off. Sites are
 * registrable domains ("acme.co.uk"), so a toggle covers every subdomain.
 */
import { ATS_HOSTS, atsAccessOf, isAtsHost, patternHost, siteOf } from "./frames.ts";

export interface SiteLists {
  enabledSites: string[];
  disabledSites: string[];
}

/** "ats" / "on": suggestions run; "disabled": an ATS (or site) turned off; "off": never turned on. */
export type SuggestStatus = "ats" | "on" | "disabled" | "off";

function webHost(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:" ? u.hostname.toLowerCase() : null;
  } catch {
    return null;
  }
}

/** "/careers*" against a path. */
const pathMatches = (glob: string, path: string) => new RegExp(`^${glob.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`).test(path);

/** Whether the list belongs on this ATS page: anywhere on a recruiting domain, only the careers paths of an HR suite. */
function atsListPage(url: string, host: string): boolean {
  if (!isAtsHost(host)) return false;
  const paths = atsAccessOf(host)?.paths;
  return !paths || paths.some((p) => pathMatches(p, new URL(url).pathname));
}

export function suggestStatus(url: string, lists: SiteLists): SuggestStatus {
  const host = webHost(url);
  if (!host) return "off";
  const site = siteOf(host);
  if (lists.disabledSites.includes(site)) return "disabled";
  if (atsListPage(url, host)) return "ats";
  return lists.enabledSites.includes(site) ? "on" : "off";
}

export const suggestOn = (url: string, lists: SiteLists) => {
  const s = suggestStatus(url, lists);
  return s === "ats" || s === "on";
};

/** The lists after turning suggestions on or off for the site of `url`. */
export function toggleSuggest(lists: SiteLists, url: string, on: boolean): SiteLists {
  const host = webHost(url);
  if (!host) return lists;
  const site = siteOf(host);
  const without = (xs: string[]) => xs.filter((x) => x !== site);
  const enabledSites = without(lists.enabledSites);
  const disabledSites = without(lists.disabledSites);
  if (on && !isAtsHost(host)) enabledSites.push(site);
  if (!on && isAtsHost(host)) disabledSites.push(site);
  return { enabledSites, disabledSites };
}

/** Match patterns for a whole site: the bare domain and its subdomains. */
export function sitePatterns(site: string): string[] {
  return /^[\d.]+$/.test(site) || !site.includes(".") ? [`*://${site}/*`] : [`*://${site}/*`, `*://*.${site}/*`];
}

/**
 * What the watcher script is registered for: the hosts the candidate gave access to (`granted`,
 * Chrome's own list) that are an ATS's recruiting hosts or a site they turned on, narrowed to the
 * careers paths of an HR suite, minus the sites turned off. Without `granted`, as if every
 * access the extension can ask for had been given.
 */
export function scriptMatches(lists: SiteLists, granted?: string[]): { matches: string[]; excludeMatches: string[] } {
  const all = granted ?? [...ATS_HOSTS, ...lists.enabledSites.flatMap(sitePatterns)];
  const matches = all.flatMap((pattern) => {
    const ph = patternHost(pattern);
    if (!ph || ph === "*") return [];
    const bare = ph.replace(/^\*\./, "");
    if (isAtsHost(bare) || (ph.startsWith("*.") && atsAccessOf(bare))) {
      const paths = atsAccessOf(bare)?.paths;
      return paths ? paths.map((p) => pattern.replace(/\/\*$/, p)) : [pattern];
    }
    return lists.enabledSites.includes(siteOf(bare)) ? [pattern] : [];
  });
  return { matches: [...new Set(matches)], excludeMatches: lists.disabledSites.flatMap(sitePatterns) };
}

