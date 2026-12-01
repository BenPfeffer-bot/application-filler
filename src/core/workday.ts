/** Workday applications run over several steps; the progress bar says which one is on screen. */
export interface WorkdayStep {
  name: string;
  /** 1-based position of the current step. */
  index: number;
  total: number;
}

export function detectWorkdayStep(doc: Document): WorkdayStep | null {
  const bar = doc.querySelector('[data-automation-id="progressBar"]');
  if (!bar) return null;
  const steps = Array.from(bar.querySelectorAll('[data-automation-id^="progressBar"][data-automation-id$="Step"]'));
  const i = steps.findIndex((s) => s.getAttribute("data-automation-id") === "progressBarActiveStep");
  if (i < 0) return null;
  // The step's name is its <label>; without one, drop the "current step 2 of 5" text (any language).
  const label = steps[i].querySelector("label")?.textContent;
  const name = (label ?? steps[i].textContent ?? "")
    .replace(/[^\d]*\d+\s*\p{L}*\s*\d+/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  return { name, index: i + 1, total: steps.length };
}

/** True when the application moved to another step (two steps may share a name). */
export function stepChanged(was: WorkdayStep, now: WorkdayStep | null): boolean {
  return Boolean(now) && (now!.index !== was.index || now!.name !== was.name);
}
