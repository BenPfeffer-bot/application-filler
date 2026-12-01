import { accessFor, isAtsHost, originsToRequest, siteOf } from "../core/frames.ts";
import { suggestStatus, toggleSuggest, type SiteLists } from "../core/sites.ts";
import { CONSENT_TEXT, type Backend, type ClaudeUse } from "../core/consent.ts";
import { send, type TabFillSummary } from "../messages.ts";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const fillBtn = $<HTMLButtonElement>("fill");
let tabUrl = "";
const result = $("result");

$("options").addEventListener("click", (e) => {
  e.preventDefault();
  chrome.runtime.openOptionsPage();
});

function who(name: string, sub: string, todo: boolean) {
  $("whoName").textContent = name;
  $("whoSub").textContent = sub;
  $("who").classList.toggle("todo", todo);
}

async function init() {
  // Read now: the permission request on click must come first, while the click still counts.
  tabUrl = (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.url ?? "";
  const s = await send<{ ready: boolean; backend: Backend; claude: ClaudeUse; cvName: string | null; profile: { fullName?: string | null; headline?: string | null } | null } & SiteLists>({ type: "af:getState" });
  await showSite(s);
  if (!s.ready) return who("Connect to Claude first", "Open Settings to choose your Claude subscription or an API key.", true);
  if (!s.profile) return who("Add your CV first", "Open Settings and add your CV. Claude reads it once.", true);
  // Nothing goes to Claude before the candidate allows it here (or in Settings), for the way it goes now.
  $("consent").hidden = s.claude !== "ask";
  $("consentText").textContent = CONSENT_TEXT[s.backend];
  if (s.claude === "ask") return who("Allow Claude first", "Read what Fill sends, and to whom, below.", true);
  who(s.profile.fullName || "Your profile", s.claude === "off" ? "Sending to Claude is off: simple fields only." : s.cvName ? `From ${s.cvName}` : (s.profile.headline ?? ""), false);
  fillBtn.disabled = false;
}

$("consentYes").addEventListener("click", async () => {
  await send({ type: "af:saveSettings", consent: true });
  await init();
});

// Suggestions on focus for this tab's site: on known ATS once Chrome gave access to it, opt-in elsewhere.
const siteOn = $<HTMLInputElement>("siteOn");
let lists: SiteLists = { enabledSites: [], disabledSites: [] };

/** Whether Chrome gives the extension access to this tab's site (asked for at a click, never at install). */
const hasAccess = () => {
  const origins = accessFor(tabUrl);
  return origins.length ? chrome.permissions.contains({ origins }).catch(() => false) : Promise.resolve(false);
};

async function showSite(l: SiteLists) {
  lists = { enabledSites: l.enabledSites, disabledSites: l.disabledSites };
  let host = "";
  try {
    const u = new URL(tabUrl);
    if (u.protocol === "http:" || u.protocol === "https:") host = u.hostname;
  } catch {
    /* not a web page */
  }
  $("siteRow").hidden = !host;
  if (!host) return;
  const st = suggestStatus(tabUrl, lists);
  $("siteName").textContent = siteOf(host);
  siteOn.checked = (st === "ats" || st === "on") && (await hasAccess());
  $("siteHint").textContent = siteOn.checked
    ? "A card under blank fields offers what you've filled before. Turn off to keep it quiet here."
    : st === "disabled" && isAtsHost(host)
      ? "Off on this site. Fill still works from this popup."
      : "Off. Turn on to get a card under blank fields on this site (Chrome asks for access).";
}

siteOn.addEventListener("change", async () => {
  const on = siteOn.checked;
  const origins = accessFor(tabUrl);
  // Ask first, while the click still counts as the candidate's gesture.
  if (on && !(await chrome.permissions.request({ origins }).catch(() => false))) {
    siteOn.checked = false;
    return;
  }
  // Turned off: the access goes back too, so nothing of the extension's stays on the site.
  if (!on) await chrome.permissions.remove({ origins }).catch(() => false);
  const next = toggleSuggest(lists, tabUrl, on);
  await send({ type: "af:saveSettings", ...next });
  await showSite(next);
  if (on) {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    // Start it on the open page too, instead of waiting for a reload.
    if (tab?.id) await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["suggest.js"] }).catch(() => undefined);
  }
});

fillBtn.addEventListener("click", async () => {
  fillBtn.disabled = true;
  fillBtn.textContent = "Filling…";
  result.textContent = "";
  result.classList.remove("err");
  try {
    // Application forms in frames from another origin (ATS embeds) need site access. Ask only for
    // this page's site and the known applicant tracking systems; without it, the page itself is filled.
    await chrome.permissions.request({ origins: originsToRequest(tabUrl) }).catch(() => false);
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) throw new Error("No active tab");
    const r = await send<TabFillSummary>({ type: "af:fillTab", tabId: tab.id });
    const items = r.reports.flatMap((x) => x.items);
    const count = (st: string) => items.filter((i) => i.status === st).length;
    $("tFilled").textContent = String(r.filled);
    $("tCheck").textContent = String(count("check"));
    $("tOpen").textContent = String(count("open"));
    $("tCheckBox").classList.toggle("hot", count("check") > 0);
    $("tally").hidden = !r.fields;
    const step = r.reports.find((x) => x.step)?.step;
    const blocks = r.reports.reduce((n, x) => n + x.added.experience + x.added.education, 0);
    result.textContent = !r.fields
      ? "No form fields found on this page."
      : [
          blocks ? `Added ${blocks} experience/education block${blocks > 1 ? "s" : ""}.` : "",
          count("open") ? "Open questions: click Draft in the panel on the page for a first draft." : "",
          step ? `Step ${step.index} of ${step.total} (${step.name}): click Save and Continue yourself, then Fill again.` : "",
          r.errors.length ? `Claude couldn't be reached, so only simple fields were filled: ${r.errors[0]}` : "",
        ]
          .filter(Boolean)
          .join(" ");
    if (r.errors.length) result.classList.add("err");
  } catch (e) {
    result.textContent = e instanceof Error ? e.message : String(e);
    result.classList.add("err");
  } finally {
    fillBtn.disabled = false;
    fillBtn.textContent = "Fill this application";
  }
});

init().catch((e) => who("Something went wrong", String(e), true));
