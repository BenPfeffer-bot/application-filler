/**
 * A local record of what the extension shared, and where: CVs read, pages filled, drafts
 * written. Kept in this browser only, newest first, capped, and clearable in settings.
 */
export interface ActivityEntry {
  time: number;
  /** "list": the field list showed or filled saved details (no Claude call). */
  kind: "cv" | "fill" | "draft" | "list";
  /** The website involved ("boards.greenhouse.io"), or the CV file name. */
  site: string;
  /** What happened, in plain words. */
  summary: string;
  /** What was sent to Claude for it. */
  sent: string;
}

export const MAX_ACTIVITY = 200;

export function addActivity(list: ActivityEntry[], entry: ActivityEntry): ActivityEntry[] {
  return [entry, ...list].slice(0, MAX_ACTIVITY);
}

export function hostOf(url: string | undefined): string {
  try {
    return url ? new URL(url).host || "this page" : "this page";
  } catch {
    return "this page";
  }
}
