/**
 * Who may ask the background for what. Extension pages (popup, settings) may do anything.
 * Content scripts run inside job sites and are treated as potentially compromised: they may
 * only ask for the fill's field matching, a draft, to remember answers from their own page,
 * to switch answer memory to "always" (the panel's button), for one field's suggestion, and to
 * fill their own tab (the suggestion card's "Fill whole form"). They can't read settings,
 * replace the CV or profile, change the API key, fill other tabs, or run their own prompts.
 */
import { MATCH_SYSTEM_PROMPT } from "./llmMatcher.ts";

export type SenderKind = "extension" | "content";

export function senderKind(sender: { id?: string; url?: string; tab?: unknown }, extensionId: string, extensionOrigin: string): SenderKind | null {
  if (sender.id !== extensionId) return null;
  return (sender.url ?? "").startsWith(extensionOrigin) ? "extension" : "content";
}

const MAX_PROMPT = 1_000_000;
const MAX_FIELD = 20_000;

/**
 * Pages can ask for field matching and drafts, which spend the candidate's Claude quota.
 * A Fill makes one or two match requests per frame and drafts are one click each, so a few
 * dozen a minute per tab is plenty; beyond that the page is refused.
 */
export class RateLimiter {
  private hits = new Map<string, number[]>();
  constructor(
    private readonly max = 30,
    private readonly windowMs = 60_000,
    private readonly now: () => number = Date.now,
  ) {}

  /** True when the call is allowed (and counts it). */
  take(key: string): boolean {
    const t = this.now();
    const recent = (this.hits.get(key) ?? []).filter((x) => t - x < this.windowMs);
    if (recent.length >= this.max) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(t);
    this.hits.set(key, recent);
    return true;
  }
}

/** Null when the message is allowed; otherwise why it was refused. */
export function refusal(msg: { type: string } & Record<string, unknown>, kind: SenderKind | null): string | null {
  if (!kind) return "unknown sender";
  if (kind === "extension") return null;
  switch (msg.type) {
    case "af:draft":
    case "af:rememberAnswers":
      return null;
    case "af:match": {
      const req = msg.req as { system?: unknown; user?: unknown } | undefined;
      if (req?.system !== MATCH_SYSTEM_PROMPT) return "match requests must use the matcher's instructions";
      if (typeof req.user !== "string" || req.user.length > MAX_PROMPT) return "match request too large";
      return null;
    }
    case "af:suggest": {
      const f = msg.field as { label?: unknown } | undefined;
      if (!f || typeof f !== "object" || typeof f.label !== "string") return "a suggestion needs one field";
      return JSON.stringify(f).length > MAX_FIELD ? "field description too large" : null;
    }
    case "af:openSettings":
      return Object.keys(msg).length === 1 ? null : "opening Settings takes no data";
    case "af:fillMyTab":
      // The tab is always the sender's own; a page can't name another one.
      return Object.keys(msg).length === 1 ? null : "pages can only fill their own tab";
    case "af:saveSettings": {
      const keys = Object.keys(msg).filter((k) => k !== "type");
      return keys.length === 1 && keys[0] === "rememberMode" && msg.rememberMode === "always" ? null : "pages may only turn on answer memory";
    }
    default:
      return `${msg.type} isn't available to pages`;
  }
}
