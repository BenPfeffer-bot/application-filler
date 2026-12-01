import type { CvFile } from "./core/fill.ts";
import type { MatchRequest } from "./core/llmMatcher.ts";
import type { Extra, Profile } from "./core/profile.ts";
import type { FillPageReport } from "./core/pipeline.ts";
import type { Answer, CapturedAnswer, NeverEntry, RememberMode } from "./core/answers.ts";
import type { DraftInput } from "./core/drafts.ts";
import type { FieldDescriptor } from "./core/fields.ts";
import type { Vault } from "./core/vault.ts";
import type { SkillCounting, SkillOverride } from "./core/skills.ts";
import type { Backend, GpaPolicy } from "./storage.ts";

export type Message =
  | { type: "af:match"; req: MatchRequest }
  | { type: "af:importCv"; cv: CvFile }
  | { type: "af:fillTab"; tabId: number }
  | { type: "af:getState" }
  | { type: "af:testConnection" }
  | { type: "af:draft"; input: DraftInput }
  | { type: "af:rememberAnswers"; answers: CapturedAnswer[]; host: string }
  /** From the suggestion card: the known value for one focused field. */
  | { type: "af:suggest"; field: FieldDescriptor }
  /** From the suggestion card: run a Fill on the sender's own tab. */
  | { type: "af:fillMyTab" }
  /** From the field list: open Settings at the saved details. */
  | { type: "af:openSettings" }
  /** From the field list's frame: a pick to record in Activity (label and kind of entry, never the value). */
  | { type: "af:listUsed"; label: string; kind: string }
  /** From Settings: delete everything the extension keeps. */
  | { type: "af:deleteAll" }
  | {
      type: "af:saveSettings";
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
      /** Sites where suggestions on focus are turned on / off (see core/sites.ts). */
      enabledSites?: string[];
      disabledSites?: string[];
      vault?: Vault;
      /** Clear the activity record. */
      activity?: [];
      /** Allow (true) or withdraw (false) sending to Claude for the way it goes now (core/consent.ts). */
      consent?: boolean;
      /** "Don't send anything to Claude". */
      noClaude?: boolean;
    };

export type Reply<T> = { ok: true; data: T } | { ok: false; error: string };

export interface TabFillSummary {
  frames: number;
  filled: number;
  fields: number;
  errors: string[];
  reports: FillPageReport[];
}

export async function send<T>(msg: Message): Promise<T> {
  const r = (await chrome.runtime.sendMessage(msg)) as Reply<T> | undefined;
  if (!r) throw new Error("No response from background");
  if (!r.ok) throw new Error(r.error);
  return r.data;
}

/** A draft for an open question, already cut to the field's limit. */
export interface DraftReply {
  answer: string;
  basedOn: string[];
  /** True when the model ran over the limit and the draft was cut at a sentence. */
  trimmed: boolean;
}
