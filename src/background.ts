import type { CvFile } from "./core/fill.ts";
import type { MatchRequest } from "./core/llmMatcher.ts";
import { answersForPrompt, mergeAnswers, remembered, setSavedAnswers, type Answer, type CapturedAnswer, type NeverEntry, type Remembered, type RememberMode } from "./core/answers.ts";
import { approvedFrames } from "./core/frames.ts";
import { scriptMatches, suggestOn } from "./core/sites.ts";
import { entriesFor, type EntryList, type Vault } from "./core/vault.ts";
import type { FieldDescriptor } from "./core/fields.ts";
import type { FillPageReport } from "./core/pipeline.ts";
import type { SkillCounting, SkillOverride } from "./core/skills.ts";
import { migrateProfile, withGpaPolicy, type Extra, type Profile } from "./core/profile.ts";
import { claudeDrafter, claudeMatcher, parseCvWithClaude } from "./llm/claude.ts";
import { buildDraftRequest, fitToLimit, type DraftInput } from "./core/drafts.ts";
import { parseCvWithSubscription, pingSubscription, subscriptionDrafter, subscriptionMatcher } from "./llm/subscription.ts";
import type { DraftReply, Message, Reply, TabFillSummary } from "./messages.ts";
import { RateLimiter, refusal, senderKind } from "./core/messagePolicy.ts";
import { addActivity, hostOf, type ActivityEntry } from "./core/activity.ts";

// Saved details never go to a content script through storage: only extension pages (settings, the popup,
// the field list's frame, none of which read storage themselves) and this worker may use it. Run on every start.
void chrome.storage.local.setAccessLevel?.({ accessLevel: "TRUSTED_CONTEXTS" })?.catch?.(() => undefined);

async function logActivity(entry: Omit<ActivityEntry, "time">) {
  const { activity } = await loadState();
  await saveState({ activity: addActivity(activity, { ...entry, time: Date.now() }) });
}

const pageCalls = new RateLimiter();
/** Suggestions are cheap (no Claude call) but each one hands the page a profile value. */
const suggestCalls = new RateLimiter(120);
const pageFills = new RateLimiter(3);
import { loadState, saveState, DEFAULT_EXTRAS, type Backend, type GpaPolicy, type StoredState } from "./storage.ts";
import { claudeUse, notSentWhy } from "./core/consent.ts";

/** The state, if the candidate allowed sending to Claude for the way it goes now (and didn't turn sending off); else why not. */
async function mayUseClaude(): Promise<StoredState> {
  const s = await loadState();
  const use = claudeUse(s);
  if (use !== "allowed") throw new Error(notSentWhy(use));
  return s;
}
import type { RunPayload } from "./content.ts";

async function requireKey() {
  const s = await loadState();
  if (!s.apiKey) throw new Error("Add your Anthropic API key in the extension options first.");
  // The base URL override is the benchmark's caching proxy; the extension build always talks to Anthropic.
  return { apiKey: s.apiKey, baseURL: __AF_BENCH__ ? s.apiBaseUrl : null };
}

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

async function cvToText(cv: CvFile): Promise<string | null> {
  if (cv.mime === "application/pdf") return null; // sent to Claude as a document block
  const bytes = Uint8Array.from(atob(cv.base64), (c) => c.charCodeAt(0));
  if (cv.mime === DOCX_MIME || cv.name.toLowerCase().endsWith(".docx")) {
    const mammoth = await import("mammoth");
    const res = await mammoth.extractRawText({ arrayBuffer: bytes.buffer });
    return res.value;
  }
  return new TextDecoder().decode(bytes);
}

export async function importCv(cv: CvFile): Promise<Profile> {
  const { backend } = await mayUseClaude();
  const text = await cvToText(cv);
  const profile = backend === "api" ? await parseCvWithClaude(await requireKey(), cv, text) : await parseCvWithSubscription(cv, text);
  await saveState({ cv, profile });
  await logActivity({ kind: "cv", site: cv.name, summary: "Read your CV into the profile", sent: "Your CV file" });
  return profile;
}

export async function fillTab(tabId: number): Promise<TabFillSummary> {
  const s = await loadState();
  if (!s.profile) throw new Error("Upload your CV in the extension options first.");
  const payload: RunPayload = {
    profile: withGpaPolicy(s.profile, s.gpaPolicy),
    skills: { counting: s.skillCounting, overrides: s.skillOverrides },
    extras: answersForPrompt(s.answers),
    rememberMode: s.rememberMode,
    neverRemember: s.neverRemember.map((n) => n.key),
    cv: s.cv,
    today: new Date().toISOString(),
    // Nothing goes to Claude unless the candidate allowed it: else local matching only, as with no key.
    useLlm: claudeUse(s) === "allowed" && (s.backend === "subscription" || Boolean(s.apiKey)),
  };
  // Probe every frame we can access for its URL; this injects no user data.
  let probe: chrome.scripting.InjectionResult<string>[];
  try {
    probe = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: () => location.href });
  } catch {
    // No permission for some cross-origin frames: fall back to the top frame only.
    probe = await chrome.scripting.executeScript({ target: { tabId }, func: () => location.href });
  }
  const top = probe.find((r) => r.frameId === 0)?.result ?? "";
  const frameIds = approvedFrames(
    top,
    probe.map((r) => ({ frameId: r.frameId, url: String(r.result ?? "") })),
  );
  const target: chrome.scripting.InjectionTarget = { tabId, frameIds };
  await chrome.scripting.executeScript({ target, files: ["content.js"] });
  const results = await chrome.scripting.executeScript({
    target,
    func: (p: RunPayload) => (globalThis as unknown as { __afRun: (p: RunPayload) => Promise<unknown> }).__afRun(p),
    args: [payload],
  });
  const reports = results.map((r) => r.result as FillPageReport | undefined).filter((r): r is FillPageReport => !!r);
  const filled = reports.reduce((n, r) => n + r.filled.length, 0);
  const cvAttached = Boolean(s.cv && reports.some((r) => r.items.some((i) => i.value === s.cv!.name && r.filled.includes(i.fieldId))));
  if (reports.some((r) => r.fieldCount))
    await logActivity({
      kind: "fill",
      site: hostOf(top),
      summary: `Filled ${filled} of ${reports.reduce((n, r) => n + r.fieldCount, 0)} fields${cvAttached ? " and attached your CV" : ""}${results.length > 1 ? ` across ${results.length} frames` : ""}`,
      sent: payload.useLlm
        ? "Your profile, your saved answers, the form's questions, the page title and the start of the page's text (up to about 1,500 characters)"
        : claudeUse(s) === "off"
          ? "Nothing (sending to Claude is off)"
          : claudeUse(s) === "ask"
            ? "Nothing (sending to Claude not allowed yet)"
            : "Nothing (Claude not connected)",
    });
  return {
    frames: results.length,
    filled: reports.reduce((n, r) => n + r.filled.length, 0),
    fields: reports.reduce((n, r) => n + r.fieldCount, 0),
    errors: reports.flatMap((r) => (r.error ? [r.error] : [])),
    reports,
  };
}

async function matchFields(req: MatchRequest) {
  const { backend } = await mayUseClaude();
  return (backend === "api" ? claudeMatcher(await requireKey()) : subscriptionMatcher()).matchFields(req);
}

/** The top frame's posting, for forms embedded in an iframe (Greenhouse, Lever embeds). */
async function topPosting(tabId: number): Promise<{ title: string; text: string } | null> {
  try {
    const [r] = await chrome.scripting.executeScript({
      target: { tabId, frameIds: [0] },
      func: () => (globalThis as unknown as { __afPosting?: () => { title: string; text: string } }).__afPosting?.() ?? null,
    });
    return (r?.result as { title: string; text: string } | null) ?? null;
  } catch {
    return null;
  }
}

/** Draft an answer to an open question, from the profile, the candidate's answers and the posting. */
export async function draftAnswer(input: DraftInput, from?: { tabId?: number; frameId?: number; url?: string }): Promise<DraftReply> {
  const s = await mayUseClaude();
  if (!s.profile) throw new Error("Upload your CV in the extension options first.");
  if (s.backend === "api" && !s.apiKey) throw new Error("Add your Anthropic API key in the extension options first.");
  let job = input;
  if (from?.tabId !== undefined && from.frameId && input.posting.length < 500) {
    const top = await topPosting(from.tabId);
    if (top && top.text.length > input.posting.length) job = { ...input, posting: top.text, pageTitle: top.title || input.pageTitle };
  }
  const req = buildDraftRequest(job, withGpaPolicy(s.profile, s.gpaPolicy), answersForPrompt(s.answers));
  const res = await (s.backend === "api" ? claudeDrafter(await requireKey()) : subscriptionDrafter()).draft(req);
  const answer = fitToLimit(res.answer, input.limit);
  await logActivity({
    kind: "draft",
    site: hostOf(from?.url),
    summary: `Drafted an answer to "${input.question.slice(0, 80)}"`,
    sent: "Your profile, your saved answers, the question and the job posting text",
  });
  return { answer, basedOn: res.based_on, trimmed: answer !== res.answer.trim() };
}

/** Checks that the selected backend can be reached; returns a human-readable status. */
export async function testConnection(): Promise<string> {
  const s = await loadState();
  if (s.backend === "api") return s.apiKey ? "An API key is saved." : "No API key saved yet.";
  const use = claudeUse(s);
  if (use !== "allowed") throw new Error(notSentWhy(use)); // the check itself runs Claude Code
  return `Connected to ${await pingSubscription()}.`;
}

async function getState() {
  const s = await loadState();
  const saved = s.answers.filter((a) => a.source === "saved").map((a) => ({ label: a.question, value: a.answer }));
  return {
    backend: s.backend,
    ready: s.backend === "subscription" || Boolean(s.apiKey),
    /** allowed, ask (not allowed yet for this way of sending) or off (core/consent.ts). */
    claude: claudeUse(s),
    claudeConsent: s.claudeConsent,
    noClaude: s.noClaude,
    hasApiKey: Boolean(s.apiKey),
    cvName: s.cv?.name ?? null,
    profile: s.profile,
    /** Saved answers in the old shape, with suggested questions when none are saved yet. */
    extras: saved.length ? saved : DEFAULT_EXTRAS,
    answers: s.answers,
    rememberMode: s.rememberMode,
    neverRemember: s.neverRemember,
    gpaPolicy: s.gpaPolicy,
    skillCounting: s.skillCounting,
    skillOverrides: s.skillOverrides,
    activity: s.activity,
    enabledSites: s.enabledSites,
    disabledSites: s.disabledSites,
    vault: s.vault,
  };
}

async function saveSettings(m: {
  backend?: Backend;
  apiKey?: string | null;
  extras?: Extra[];
  answers?: Answer[];
  rememberMode?: RememberMode;
  neverRemember?: NeverEntry[];
  profile?: Profile | null;
  gpaPolicy?: GpaPolicy;
  skillCounting?: SkillCounting;
  skillOverrides?: SkillOverride[];
  activity?: [];
  enabledSites?: string[];
  disabledSites?: string[];
  vault?: Vault;
  /** The candidate allowed (true) or withdrew (false) sending to Claude, for the way it goes now (or `backend`, saved alongside). */
  consent?: boolean;
  noClaude?: boolean;
}) {
  const s = await loadState();
  const patch: Record<string, unknown> = {};
  if (m.backend !== undefined) patch.backend = m.backend;
  if (m.apiKey !== undefined) patch.apiKey = m.apiKey;
  if (m.profile !== undefined) patch.profile = m.profile && migrateProfile(m.profile);
  if (m.gpaPolicy !== undefined) patch.gpaPolicy = m.gpaPolicy;
  if (m.skillCounting !== undefined) patch.skillCounting = m.skillCounting;
  if (m.skillOverrides !== undefined) patch.skillOverrides = m.skillOverrides.filter((o) => o.skill.trim() && Number.isFinite(o.years) && o.years >= 0);
  if (m.answers !== undefined) patch.answers = m.answers;
  if (m.extras !== undefined) patch.answers = setSavedAnswers((patch.answers as Answer[] | undefined) ?? s.answers, m.extras);
  if (m.rememberMode !== undefined) patch.rememberMode = m.rememberMode;
  if (m.neverRemember !== undefined) patch.neverRemember = m.neverRemember;
  if (m.activity !== undefined) patch.activity = []; // settings can only clear it
  const strings = (xs: unknown[]) => [...new Set(xs.filter((x): x is string => typeof x === "string" && /^[a-z0-9.-]+$/i.test(x)).map((x) => x.toLowerCase()))];
  if (m.enabledSites !== undefined) patch.enabledSites = strings(m.enabledSites);
  if (m.disabledSites !== undefined) patch.disabledSites = strings(m.disabledSites);
  if (m.vault !== undefined) patch.vault = cleanVault(m.vault);
  if (m.consent !== undefined) patch.claudeConsent = m.consent === true ? { to: m.backend ?? s.backend, at: Date.now() } : null;
  if (m.noClaude !== undefined) patch.noClaude = m.noClaude === true;
  await saveState(patch);
  if (m.enabledSites !== undefined || m.disabledSites !== undefined) await syncSuggestScript();
  return true;
}

/** Store answers the candidate gave on a form. Returns what became of them (Settings wins over a form). */
export async function rememberAnswers(answers: CapturedAnswer[], host: string): Promise<Remembered> {
  const s = await loadState();
  const merged = mergeAnswers(s.answers, answers, host, new Set(s.neverRemember.map((n) => n.key)));
  await saveState({ answers: merged });
  return remembered(merged, answers);
}

/** Keep only well-formed, non-empty saved details (settings is the only writer). */
function cleanVault(v: Vault): Vault {
  const str = (x: unknown) => (typeof x === "string" ? x.trim().slice(0, 300) : "");
  const id = (x: unknown) => str(x) || crypto.randomUUID();
  return {
    addresses: (v.addresses ?? []).map((a) => ({ id: id(a.id), label: str(a.label), line1: str(a.line1), line2: str(a.line2), postalCode: str(a.postalCode), city: str(a.city), region: str(a.region), country: str(a.country) })).filter((a) => a.line1 || a.city || a.postalCode),
    emails: (v.emails ?? []).map((e) => ({ id: id(e.id), value: str(e.value) })).filter((e) => e.value),
    phones: (v.phones ?? []).map((e) => ({ id: id(e.id), value: str(e.value) })).filter((e) => e.value),
    names: (v.names ?? []).map((n) => ({ id: id(n.id), first: str(n.first), middle: str(n.middle), last: str(n.last) })).filter((n) => n.first || n.last),
  };
}

const SUGGEST_SCRIPT = "af-suggest";

/**
 * Registers the suggestion watcher on the known ATS hosts and the sites turned on, minus the
 * sites turned off. Sites whose access the candidate has since removed are left out.
 */
let syncing: Promise<void> = Promise.resolve();
export function syncSuggestScript(): Promise<void> {
  // One at a time: install, startup and a settings change can overlap, and Chrome refuses a duplicate id.
  syncing = syncing.catch(() => undefined).then(registerSuggestScript);
  return syncing;
}

async function registerSuggestScript(): Promise<void> {
  const s = await loadState();
  // Only where the candidate gave access (asked for at a click in the popup, never at install).
  const granted = (await chrome.permissions.getAll().catch(() => ({ origins: [] as string[] }))).origins ?? [];
  const { matches, excludeMatches } = scriptMatches(s, granted);
  const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [SUGGEST_SCRIPT] });
  if (existing.length) await chrome.scripting.unregisterContentScripts({ ids: [SUGGEST_SCRIPT] });
  if (!matches.length) return;
  await chrome.scripting.registerContentScripts([
    {
      id: SUGGEST_SCRIPT,
      js: ["suggest.js"],
      matches,
      excludeMatches: excludeMatches.length ? excludeMatches : undefined,
      allFrames: true,
      runAt: "document_idle",
      persistAcrossSessions: true,
    },
  ]);
}

/** Whether the sending frame is on a site where suggestions are on, judged from Chrome's sender data. */
async function suggestAllowed(sender?: chrome.runtime.MessageSender): Promise<string | null> {
  const tabUrl = sender?.tab?.url;
  if (!tabUrl || sender?.tab?.id === undefined) return null;
  const s = await loadState();
  if (!suggestOn(tabUrl, s)) return null;
  const frameOk = approvedFrames(tabUrl, [{ frameId: sender.frameId ?? 0, url: sender.url ?? "" }]).length > 0;
  return frameOk ? tabUrl : null;
}

async function suggest(field: FieldDescriptor, sender?: chrome.runtime.MessageSender): Promise<EntryList | null> {
  const tabUrl = await suggestAllowed(sender);
  if (!tabUrl) return null;
  const s = await loadState();
  if (!s.profile) return null;
  const list = entriesFor(field, withGpaPolicy(s.profile, s.gpaPolicy), s.vault, s.answers);
  if (list.entries.length) await logListUse(tabUrl, `Showed your saved ${KIND_WORDS[list.category] ?? "details"} for ${quoteLabel(field.label || field.placeholder)}`);
  return list;
}

const KIND_WORDS: Record<string, string> = { address: "addresses", name: "names", email: "emails", phone: "phones", other: "answers", "past answer": "answer" };
const quoteLabel = (label: string) => `“${label.replace(/\s+/g, " ").trim().slice(0, 80) || "a field"}”`;

/** A field-list line in Activity: the site, the field's label and the kind of entry, never a value. Repeats fold into one. */
async function logListUse(url: string | undefined, summary: string) {
  const { activity } = await loadState();
  const site = hostOf(url);
  const entry: ActivityEntry = { time: Date.now(), kind: "list", site, summary, sent: "Nothing (stays in this browser)" };
  const [top, ...rest] = activity;
  await saveState({ activity: top && top.kind === "list" && top.site === site && top.summary === summary ? [entry, ...rest] : addActivity(activity, entry) });
}

/** Clears everything the extension keeps: storage, the registered field-list script and the site access granted. */
export async function deleteAllData(): Promise<true> {
  await chrome.storage.local.clear();
  await chrome.storage.session?.clear?.();
  await chrome.scripting.unregisterContentScripts().catch(() => undefined);
  const required = new Set(chrome.runtime.getManifest().host_permissions ?? []);
  const origins = ((await chrome.permissions.getAll()).origins ?? []).filter((o) => !required.has(o));
  if (origins.length) await chrome.permissions.remove({ origins });
  return true;
}

async function fillMyTab(sender?: chrome.runtime.MessageSender): Promise<TabFillSummary> {
  if (!(await suggestAllowed(sender))) throw new Error("Suggestions are off on this site.");
  return fillTab(sender!.tab!.id!);
}

async function handle(msg: Message, sender?: chrome.runtime.MessageSender): Promise<unknown> {
  switch (msg.type) {
    case "af:match":
      return matchFields(msg.req);
    case "af:importCv":
      return importCv(msg.cv);
    case "af:fillTab":
      return fillTab(msg.tabId);
    case "af:getState":
      return getState();
    case "af:saveSettings":
      return saveSettings(msg);
    case "af:rememberAnswers":
      // A page's answers are filed under the page's own host, whatever the message claims.
      return rememberAnswers(msg.answers, sender?.tab && sender.url ? new URL(sender.url).host : msg.host);
    case "af:testConnection":
      return testConnection();
    case "af:suggest":
      return suggest(msg.field, sender);
    case "af:fillMyTab":
      return fillMyTab(sender);
    case "af:openSettings":
      await chrome.tabs.create({ url: chrome.runtime.getURL("options/options.html#saved-sect") });
      return true;
    case "af:draft":
      return draftAnswer(msg.input, { tabId: sender?.tab?.id, frameId: sender?.frameId, url: sender?.tab?.url ?? sender?.url });
    case "af:listUsed":
      // From the field list's own frame (an extension page) after a pick it showed.
      await logListUse(sender?.tab?.url, `Filled ${quoteLabel(msg.label)} from your saved ${KIND_WORDS[msg.kind] ?? "details"}`);
      return true;
    case "af:deleteAll":
      return deleteAllData();
  }
}

chrome.runtime.onMessage.addListener((msg: Message, sender, sendResponse) => {
  const kind = senderKind(sender, chrome.runtime.id, chrome.runtime.getURL(""));
  let why = refusal(msg as unknown as { type: string } & Record<string, unknown>, kind);
  if (!why && kind === "content" && (msg.type === "af:match" || msg.type === "af:draft") && !pageCalls.take(`tab:${sender.tab?.id ?? "?"}`))
    why = "too many requests from this page; wait a minute";
  if (!why && kind === "content" && msg.type === "af:suggest" && !suggestCalls.take(`tab:${sender.tab?.id ?? "?"}`)) why = "too many suggestions; wait a minute";
  if (!why && kind === "content" && msg.type === "af:fillMyTab" && !pageFills.take(`tab:${sender.tab?.id ?? "?"}`)) why = "too many fills from this page; wait a minute";
  if (why) {
    sendResponse({ ok: false, error: `Refused: ${why}.` } satisfies Reply<unknown>);
    return false;
  }
  handle(msg, sender).then(
    (data) => sendResponse({ ok: true, data } satisfies Reply<unknown>),
    (e: unknown) => sendResponse({ ok: false, error: e instanceof Error ? e.message : String(e) } satisfies Reply<unknown>),
  );
  return true; // async response
});

/**
 * An install from before the API key became the default keeps the way it sent: with no choice stored,
 * it used the subscription (the default then), so that is written down once, at the update.
 */
export async function keepBackendOnUpdate(reason: string | undefined): Promise<void> {
  if (reason !== "update") return;
  const got = await chrome.storage.local.get<Record<string, unknown>>("backend");
  if (got.backend === undefined) await saveState({ backend: "subscription" });
}

chrome.runtime.onInstalled.addListener((details) => {
  void keepBackendOnUpdate(details?.reason).catch(() => undefined);
  void syncSuggestScript().catch(() => undefined);
});
chrome.runtime.onStartup.addListener(() => void syncSuggestScript().catch(() => undefined));
// Access given or taken back (popup, Fill, chrome://extensions): the list follows it.
chrome.permissions.onAdded.addListener(() => void syncSuggestScript().catch(() => undefined));
chrome.permissions.onRemoved.addListener(() => void syncSuggestScript().catch(() => undefined));

declare const __AF_BENCH__: boolean;

/**
 * Benchmark build only: the same entry points the popup/options use, for automated testing,
 * plus pointing the API client at the caching proxy. Compiled out of the extension build.
 */
if (__AF_BENCH__) {
  (globalThis as unknown as Record<string, unknown>).applicationFiller = {
    importCv,
    fillTab,
    getState,
    // The benchmark stands in for a candidate who allowed Claude for the way it chose (core/consent.ts).
    saveSettings: async (m: Parameters<typeof saveSettings>[0]) => {
      await saveSettings(m);
      const s = await loadState();
      if (claudeUse(s) === "ask") await saveState({ claudeConsent: { to: s.backend, at: Date.now() } });
      return true;
    },
    testConnection,
    rememberAnswers,
    draftAnswer,
    syncSuggestScript,
    setApiConfig: (apiKey: string, apiBaseUrl: string | null) => saveState({ apiKey, apiBaseUrl }),
  };
}
