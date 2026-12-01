/**
 * Watches the fields of a filled form and reports answers the candidate gives themselves:
 * fields they fill in, and fields they correct. Only real user input counts (trusted events);
 * the extension's own filling and undo are ignored.
 */
import type { CapturedAnswer } from "./answers.ts";
import { buttonValue, FIELD_ATTR, findElements, type FieldDescriptor } from "./fields.ts";
import { cleanText, committedValue, displayedValue, elementsById, namedIds, noteChosen, OPTION } from "./widgets.ts";

/** Current answer shown by a field, as text ("" when blank). */
export function readAnswer(f: FieldDescriptor, els: HTMLElement[]): string {
  switch (f.kind) {
    case "file":
      return "";
    case "combobox":
      return committedValue(els[0]);
    case "select": {
      const sel = els[0] as HTMLSelectElement;
      const o = sel.options[sel.selectedIndex];
      return o && o.value ? (o.textContent ?? "").trim() : "";
    }
    case "radio":
    case "checkboxGroup": {
      const on = (e: HTMLElement) => (e instanceof HTMLButtonElement ? e.getAttribute("aria-pressed") === "true" : (e as HTMLInputElement).checked);
      const val = (e: HTMLElement) => (e instanceof HTMLButtonElement ? buttonValue(e) : (e as HTMLInputElement).value);
      const picked = els.filter(on).map((e) => f.options?.find((o) => o.value === val(e))?.label ?? val(e));
      return picked.join(", ");
    }
    case "checkbox":
      return (els[0] as HTMLInputElement).checked ? "Yes" : "No";
    default:
      return (els[0] as HTMLInputElement).value.trim();
  }
}

/**
 * The candidate just clicked an option: remember which widget it was for. Some inputs show typed
 * text and chosen options alike, so the click is the only proof. The widget is the one naming the
 * option's list, else the only one whose value became the option's label. Call the result once
 * the page has reacted.
 */
function chosenBy(option: Element, widgets: HTMLElement[]): () => void {
  const label = cleanText(option.textContent);
  const owner = widgets.filter((el) => namedIds(el).some((id) => elementsById(el.ownerDocument, id).some((list) => list.contains(option))));
  const candidates = owner.length ? owner : widgets.filter((el) => displayedValue(el) !== label);
  return () => {
    const took = candidates.filter((el) => displayedValue(el) === label);
    if (label && took.length === 1) noteChosen(took[0], label);
  };
}

export interface CaptureOptions {
  /** Which events count as the candidate's own input (overridable for tests). */
  isUserEvent?: (e: Event) => boolean;
}

/**
 * Start watching. `onAnswers` receives every field the candidate has answered so far, keyed by
 * field id, each time one changes. Returns a stop function.
 */
export function startCapture(
  doc: Document,
  fields: FieldDescriptor[],
  onAnswers: (answers: Map<string, CapturedAnswer>) => void,
  opts: CaptureOptions = {},
): () => void {
  const isUser = opts.isUserEvent ?? ((e: Event) => e.isTrusted);
  const byId = new Map(fields.map((f) => [f.id, f]));
  // Baseline = what the field showed right after the fill; only differences are the candidate's.
  const baseline = new Map<string, string>();
  for (const f of fields) {
    const els = findElements(doc, f.id);
    if (els.length) baseline.set(f.id, readAnswer(f, els));
  }
  const answers = new Map<string, CapturedAnswer>();

  const check = (fieldId: string) => {
    const f = byId.get(fieldId);
    const els = f ? findElements(doc, fieldId) : [];
    if (!f || !els.length || f.kind === "file") return;
    const now = readAnswer(f, els);
    if (now && now !== baseline.get(fieldId)) {
      answers.set(fieldId, { question: f.label, answer: now, options: f.options?.filter((o) => o.value !== "").map((o) => o.label) });
    } else answers.delete(fieldId);
    onAnswers(new Map(answers));
  };

  // The answer is read at the moment of the candidate's own input (a trusted input/change
  // event), never later: a page script that rewrites the field afterwards can't plant an answer.
  const handler = (e: Event) => {
    if (!isUser(e)) return;
    const target = e.target as Element | null;
    const tagged = target?.closest?.(`[${FIELD_ATTR}]`);
    if (tagged && e.type !== "click") {
      check(tagged.getAttribute(FIELD_ATTR)!);
      return;
    }
    // Custom dropdown options live outside the widget (portals): re-check every combobox shortly after.
    const option = e.type === "click" ? target?.closest?.(OPTION) : null;
    if (!option) return;
    const combos = fields.filter((f) => f.kind === "combobox");
    const proof = chosenBy(option, combos.flatMap((f) => findElements(doc, f.id).slice(0, 1)));
    setTimeout(() => {
      proof();
      combos.forEach((f) => check(f.id));
    }, 150);
  };
  doc.addEventListener("input", handler, true);
  doc.addEventListener("change", handler, true);
  doc.addEventListener("click", handler, true);
  return () => {
    doc.removeEventListener("input", handler, true);
    doc.removeEventListener("change", handler, true);
    doc.removeEventListener("click", handler, true);
  };
}
