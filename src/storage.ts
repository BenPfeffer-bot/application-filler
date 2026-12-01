import { migrateAnswers, setSavedAnswers, type Answer, type NeverEntry, type RememberMode } from "./core/answers.ts";
import type { CvFile } from "./core/fill.ts";
import { DEFAULT_COUNTING, type SkillCounting, type SkillOverride } from "./core/skills.ts";
import { migrateProfile, type Extra, type Profile } from "./core/profile.ts";
import type { ActivityEntry } from "./core/activity.ts";
import { EMPTY_VAULT, type Vault } from "./core/vault.ts";

/** "subscription" = Claude Code login on this computer (via the native helper); "api" = API key + credits. */
export type Backend = "subscription" | "api";

export interface StoredState {
  backend: Backend;
  apiKey: string | null;
  apiBaseUrl: string | null;
  cv: CvFile | null;
  profile: Profile | null;
  /** Answers saved in settings and learned from forms (see core/answers.ts). */
  answers: Answer[];
  /** Version of the rules `answers` were stored under; older ones are upgraded on load. */
  answersVersion: number;
  rememberMode: RememberMode;
  /** Normalized questions the candidate asked never to remember. */
  neverRemember: NeverEntry[];
  /** "share": give the GPA when a form asks for it; "never": leave GPA fields blank. */
  gpaPolicy: GpaPolicy;
  /** Per-skill years: whether internships / projects count. */
  skillCounting: SkillCounting;
  /** Years the candidate set for a skill; they replace the computed number. */
  skillOverrides: SkillOverride[];
  /** What was shared where (see core/activity.ts). */
  activity: ActivityEntry[];
  /** Suggestions on focus: sites turned on beyond the known ATS, and sites turned off (core/sites.ts). */
  enabledSites: string[];
  disabledSites: string[];
  /** Saved addresses, emails, phones and name variants the field list offers (core/vault.ts). */
  vault: Vault;
  /** Whom the candidate allowed requests to go to, and when (core/consent.ts); asked again for another way of sending. */
  claudeConsent: { to: Backend; at: number } | null;
  /** "Don't send anything to Claude": CV reading, Fill's matching and drafts send nothing. */
  noClaude: boolean;
}

export type GpaPolicy = "share" | "never";

const ANSWERS_VERSION = 2;

const DEFAULTS: StoredState = {
  // A new install starts with the API key; an install from before keeps what it used (background.ts, onInstalled).
  backend: "api",
  apiKey: null,
  apiBaseUrl: null,
  cv: null,
  profile: null,
  answers: [],
  answersVersion: ANSWERS_VERSION,
  rememberMode: "ask",
  neverRemember: [],
  gpaPolicy: "share",
  skillCounting: DEFAULT_COUNTING,
  skillOverrides: [],
  activity: [],
  enabledSites: [],
  disabledSites: [],
  vault: EMPTY_VAULT,
  claudeConsent: null,
  noClaude: false,
};

type StoredAnswers = Partial<Pick<StoredState, "answers" | "answersVersion">> & { extras?: Extra[] };

/** v0.1 stored free-form "extras"; they become saved answers. */
const hasOldExtras = (got: StoredAnswers) => Boolean(got.extras?.length && !got.answers?.length);
const outdated = (got: StoredAnswers) => got.answersVersion !== ANSWERS_VERSION || hasOldExtras(got);

/** One at a time: across the service worker and extension pages with Web Locks, else within this context. */
let queue: Promise<unknown> = Promise.resolve();
function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const locks = (navigator as Partial<Navigator>).locks;
  if (locks) return locks.request("af-answers-upgrade", fn) as Promise<T>;
  const run = queue.then(fn);
  queue = run.catch(() => undefined);
  return run;
}

/**
 * Brings stored answers to the current version. They are read again inside the lock, so an answer saved since the
 * caller's read is kept and a second upgrade finds nothing to do. Every writer of answers loads the state first,
 * and so writes after the upgrade.
 */
function upgradeAnswers(): Promise<StoredAnswers> {
  return exclusive(async () => {
    const got = (await chrome.storage.local.get<Record<string, unknown>>(["answers", "answersVersion", "extras"])) as StoredAnswers;
    if (!outdated(got)) return got;
    const fromExtras = hasOldExtras(got);
    const next = { answers: migrateAnswers(fromExtras ? setSavedAnswers([], got.extras!) : (got.answers ?? [])), answersVersion: ANSWERS_VERSION };
    await chrome.storage.local.set(next);
    if (fromExtras) await chrome.storage.local.remove("extras");
    return next;
  });
}

export async function loadState(): Promise<StoredState> {
  const keys: string[] = [...Object.keys(DEFAULTS), "extras"];
  const got = (await chrome.storage.local.get<Record<string, unknown>>(keys)) as Partial<StoredState> & { extras?: Extra[] };
  if (outdated(got)) Object.assign(got, await upgradeAnswers());
  delete got.extras;
  // Profiles saved by earlier versions gain the new fields (projects, GPA scale, …) empty.
  if (got.profile) got.profile = migrateProfile(got.profile);
  return { ...DEFAULTS, ...got };
}

export async function saveState(patch: Partial<StoredState>): Promise<void> {
  await chrome.storage.local.set(patch);
}

/** Screening questions suggested in settings until the candidate saves their own answers. */
export const DEFAULT_EXTRAS: Extra[] = [
  { label: "Legally authorized to work in the country of the job", value: "" },
  { label: "Requires visa sponsorship", value: "" },
  { label: "Salary expectation", value: "" },
  { label: "Notice period / earliest start date", value: "" },
  { label: "Willing to relocate", value: "" },
  { label: "GPA", value: "" },
];
