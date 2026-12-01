// Backend that uses the Claude subscription of whoever is logged in to Claude Code on this
// computer. The extension sends requests to a native messaging host (native-host/host.mjs),
// which runs the `claude` CLI. No API key or API credits involved.
import { z } from "zod";
import type { CvFile } from "../core/fill.ts";
import { MatchResponseSchema, type LlmClient, type MatchRequest, type MatchResponse } from "../core/llmMatcher.ts";
import { ProfileSchema, type Profile } from "../core/profile.ts";
import { DraftResponseSchema, type DraftClient, type DraftRequest, type DraftResponse } from "../core/drafts.ts";
import { PARSE_INSTRUCTION, PARSE_SYSTEM } from "./prompts.ts";

export const HOST_NAME = "com.applicationfiller.claude";
export const SUBSCRIPTION_MODEL = "claude-opus-5-5";

type HostReply<T> = { ok: true; data: T } | { ok: false; error: string };

async function callHost<T>(msg: Record<string, unknown>): Promise<T> {
  let reply: HostReply<T> | undefined;
  try {
    reply = (await chrome.runtime.sendNativeMessage(HOST_NAME, msg)) as HostReply<T> | undefined;
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    if (/not found|forbidden/i.test(m))
      throw new Error("The Claude Code helper isn't installed for this copy of the extension. In the project folder run: npm run install-host -- --unpacked <extension folder> for a copy loaded from a folder (the GitHub zip), or npm run install-host -- --extension-id <extension id> for the Microsoft Edge Add-ons build (see the README's Install section), then restart the browser. Or use an API key in Settings.");
    throw new Error(`Claude Code helper failed: ${m}`);
  }
  if (!reply) throw new Error("No reply from the Claude Code helper.");
  if (!reply.ok) throw new Error(friendlyHostError(reply.error));
  return reply.data;
}

/**
 * The helper's errors can hold local paths and Claude Code's raw output; they're shown in the
 * popup and on job sites, so only a plain explanation is passed on. Details go to the console.
 */
export function friendlyHostError(raw: string): string {
  console.warn("Claude Code helper error:", raw);
  if (/could not start Claude Code/i.test(raw)) return "Claude Code couldn't be started. Check that it's installed and logged in, then run npm run install-host -- --unpacked <extension folder> for a copy loaded from a folder (the GitHub zip), or npm run install-host -- --extension-id <extension id> for the Microsoft Edge Add-ons build again.";
  if (/log ?in|logged|authenticat|unauthori[sz]ed|\b401\b|oauth/i.test(raw)) return "Claude Code isn't logged in. Open a terminal, run claude, and log in.";
  if (/usage limit|rate limit|\b429\b|overloaded|\b529\b/i.test(raw)) return "Claude is busy or your usage limit was reached. Try again in a few minutes.";
  if (/timed? ?out|SIGTERM/i.test(raw)) return "Claude Code took too long to answer. Try again.";
  return "Claude Code reported an error. Details are in the extension's service worker console.";
}

export async function pingSubscription(): Promise<string> {
  return (await callHost<{ version: string }>({ kind: "ping" })).version;
}

const jsonSchema = (s: z.ZodType) => z.toJSONSchema(s) as Record<string, unknown>;

export async function parseCvWithSubscription(cv: CvFile, cvText: string | null): Promise<Profile> {
  const data = await callHost<unknown>({
    kind: "complete",
    model: SUBSCRIPTION_MODEL,
    effort: "medium",
    system: PARSE_SYSTEM,
    prompt: cvText ? `<cv>\n${cvText}\n</cv>\n\n${PARSE_INSTRUCTION}` : PARSE_INSTRUCTION,
    schema: jsonSchema(ProfileSchema),
    file: cvText ? undefined : { name: cv.name, base64: cv.base64 },
  });
  return ProfileSchema.parse(data);
}

export function subscriptionMatcher(): LlmClient {
  return {
    async matchFields(req: MatchRequest): Promise<MatchResponse> {
      const data = await callHost<unknown>({
        kind: "complete",
        model: SUBSCRIPTION_MODEL,
        effort: "low",
        system: req.system,
        prompt: req.user,
        schema: jsonSchema(MatchResponseSchema),
      });
      return MatchResponseSchema.parse(data);
    },
  };
}

export function subscriptionDrafter(): DraftClient {
  return {
    async draft(req: DraftRequest): Promise<DraftResponse> {
      const data = await callHost<unknown>({
        kind: "complete",
        model: SUBSCRIPTION_MODEL,
        effort: "medium",
        system: req.system,
        prompt: req.user,
        schema: jsonSchema(DraftResponseSchema),
      });
      return DraftResponseSchema.parse(data);
    },
  };
}
