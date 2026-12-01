import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { MatchResponseSchema, type LlmClient, type MatchRequest, type MatchResponse } from "../core/llmMatcher.ts";
import { ProfileSchema, type Profile } from "../core/profile.ts";
import { DraftResponseSchema, type DraftClient, type DraftRequest, type DraftResponse } from "../core/drafts.ts";
import type { CvFile } from "../core/fill.ts";
import { PARSE_SYSTEM, PARSE_INSTRUCTION } from "./prompts.ts";

export const MODEL = "claude-opus-5-5";
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

export interface ClaudeConfig {
  apiKey: string;
  /** Optional override, used by the benchmark's caching proxy. */
  baseURL?: string | null;
}

function client(cfg: ClaudeConfig): Anthropic {
  return new Anthropic({
    apiKey: cfg.apiKey,
    baseURL: cfg.baseURL || undefined,
    dangerouslyAllowBrowser: true, // runs in the extension's service worker with the user's own key
    maxRetries: 3,
  });
}

function checkStop(msg: { stop_reason: string | null; stop_details?: unknown }): void {
  if (msg.stop_reason === "refusal") throw new Error(`Claude declined the request (${JSON.stringify(msg.stop_details ?? null)})`);
  if (msg.stop_reason === "max_tokens") throw new Error("Claude's answer was cut off (max_tokens)");
}

export async function parseCvWithClaude(cfg: ClaudeConfig, cv: CvFile, cvText: string | null): Promise<Profile> {
  const content: Anthropic.Beta.BetaContentBlockParam[] =
    cv.mime === "application/pdf" && !cvText
      ? [
          { type: "document", source: { type: "base64", media_type: "application/pdf", data: cv.base64 } },
          { type: "text", text: PARSE_INSTRUCTION },
        ]
      : [{ type: "text", text: `<cv>\n${cvText ?? ""}\n</cv>\n\n${PARSE_INSTRUCTION}` }];

  const msg = await client(cfg).beta.messages.parse({
    model: MODEL,
    max_tokens: 16000,
    betas: [FALLBACK_BETA],
    fallbacks: "default",
    system: PARSE_SYSTEM,
    messages: [{ role: "user", content }],
    output_config: { effort: "medium", format: betaZodOutputFormat(ProfileSchema) },
  });
  checkStop(msg);
  if (!msg.parsed_output) throw new Error("Claude returned no parsable profile");
  return msg.parsed_output;
}

export function claudeMatcher(cfg: ClaudeConfig): LlmClient {
  return {
    async matchFields(req: MatchRequest): Promise<MatchResponse> {
      const msg = await client(cfg).beta.messages.parse({
        model: MODEL,
        max_tokens: 16000,
        betas: [FALLBACK_BETA],
        fallbacks: "default",
        system: req.system,
        messages: [{ role: "user", content: req.user }],
        output_config: { effort: "low", format: betaZodOutputFormat(MatchResponseSchema) },
      });
      checkStop(msg);
      if (!msg.parsed_output) throw new Error("Claude returned no parsable answer");
      return msg.parsed_output;
    },
  };
}

export function claudeDrafter(cfg: ClaudeConfig): DraftClient {
  return {
    async draft(req: DraftRequest): Promise<DraftResponse> {
      const msg = await client(cfg).beta.messages.parse({
        model: MODEL,
        max_tokens: 8000,
        betas: [FALLBACK_BETA],
        fallbacks: "default",
        system: req.system,
        messages: [{ role: "user", content: req.user }],
        output_config: { effort: "medium", format: betaZodOutputFormat(DraftResponseSchema) },
      });
      checkStop(msg);
      if (!msg.parsed_output) throw new Error("Claude returned no draft");
      return msg.parsed_output;
    },
  };
}
