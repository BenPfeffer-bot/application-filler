/**
 * Whether the extension may send anything to Claude (Edge Add-ons policy 1.5.3): only after the
 * candidate allowed it in the extension's own page, for the way requests go now (the API key
 * sends to Anthropic; the subscription goes through Claude Code on this computer), and never
 * while "Don't send anything to Claude" is on.
 */
export type Backend = "subscription" | "api";
export interface ConsentState {
  backend: Backend;
  claudeConsent: { to: Backend; at: number } | null;
  noClaude: boolean;
}

/** `allowed`: may send. `ask`: the candidate hasn't allowed it for this way of sending. `off`: they turned sending off. */
export type ClaudeUse = "allowed" | "ask" | "off";

export function claudeUse(s: ConsentState): ClaudeUse {
  if (s.noClaude) return "off";
  return s.claudeConsent?.to === s.backend ? "allowed" : "ask";
}

const WHAT =
  "your CV file (when you read it), your profile, your saved answers and the form's questions (when you click Fill), the page title and the start of the page's text (up to about 1,500 characters), and for a draft the question and the job posting (up to about 8,000 characters)";

/** What is sent, and to whom, for each way of sending: the words the candidate agrees to. */
export const CONSENT_TEXT: Record<Backend, string> = {
  api: `When you read a CV, click Fill or ask for a draft, the extension sends Anthropic (the company that makes Claude), through your API key: ${WHAT}. Nothing is sent before you allow it, and only when you act.`,
  subscription: `When you read a CV, click Fill or ask for a draft, the extension sends Claude Code on this computer, which passes it to Anthropic under your Claude login: ${WHAT}. Nothing is sent before you allow it, and only when you act.`,
};

/** Why nothing was sent, for an error or an Activity line. */
export function notSentWhy(use: Exclude<ClaudeUse, "allowed">): string {
  return use === "off"
    ? "Sending to Claude is off in Settings (Don't send anything to Claude)."
    : "Allow sending to Claude first: Settings, Connect to Claude.";
}
