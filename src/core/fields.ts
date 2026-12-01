import { norm } from "./match.ts";
import { adapterFor, backedOptions, comboLabel, displayedValue, findComboboxes, isTypeahead, staticOptions, type Adapter } from "./widgets.ts";

/**
 * Scans a document for fillable form controls and describes each one in a way that
 * both the rule matcher and the LLM can reason about.
 */

export type FieldKind =
  | "text"
  | "email"
  | "tel"
  | "url"
  | "number"
  | "date"
  | "month"
  | "textarea"
  | "select"
  | "radio"
  | "checkbox"
  | "checkboxGroup"
  | "file"
  /** Custom dropdown widget (react-select, Workday prompt, ARIA combobox, listbox button). */
  | "combobox";

export interface FieldOption {
  value: string;
  label: string;
}

/** How much of a dropdown's list its `options` cover. Only a complete list can be chosen from freely. */
export type Completeness = "complete" | "partial" | "unknown";

export interface FieldDescriptor {
  id: string;
  kind: FieldKind;
  label: string;
  name: string;
  placeholder: string;
  autocomplete: string;
  required: boolean;
  /** Nearest section heading / fieldset legend, e.g. "Education". */
  section: string;
  /** Tick boxes only: the legend or ARIA label of the group around it (not a heading). */
  group?: string;
  options?: FieldOption[];
  /** Comboboxes only: whether `options` is the whole list. */
  completeness?: Completeness;
  /** Comboboxes only: why its list couldn't be read, or be chosen from. */
  unread?: string;
  /** Comboboxes only: what kind of widget it is. */
  widget?: Pick<Adapter, "family" | "autoChoose" | "searchable">;
  /** Value present before filling (empty string when blank). */
  currentValue: string;
  /** Character limit from the maxlength attribute, when the page sets one. */
  maxLength?: number;
  /**
   * Inside a repeating Work Experience / Education block: which profile entry it stands for
   * (index 0 = most recent). `extra` when the page has more blocks than the profile has entries.
   */
  block?: { kind: "experience" | "education"; index: number; extra: boolean };
  /** Dropdown that takes several choices (react-select multi, "select all that apply"). */
  multiple?: boolean;
  /** Text box backed by a results list (location pickers): only a picked result is kept. */
  typeahead?: boolean;
}

/** A dropdown that can't be searched is only worth asking about when its whole list was read. */
export function canBeAsked(f: FieldDescriptor): boolean {
  return !f.widget || (f.widget.autoChoose && (f.widget.searchable || f.completeness === "complete"));
}

export const FIELD_ATTR = "data-af-id";
/** Tags of the suggestion watcher: its own, so it never renumbers a Fill's fields mid-fill. */
export const SUGGEST_ATTR = "data-af-sid";
/** On <html> while a Fill runs: the suggestion watcher stays quiet. */
export const FILLING_ATTR = "data-af-filling";
const SKIP_INPUT_TYPES = new Set(["hidden", "submit", "button", "reset", "image", "password", "search", "range", "color"]);

type Control = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

/** Collapse whitespace only (keeps required markers for detection). */
function squash(text: string | null | undefined): string {
  return (text ?? "").replace(/\s+/g, " ").trim();
}

export function clean(text: string | null | undefined): string {
  return (text ?? "").replace(/\s+/g, " ").replace(/[*:]+\s*$/, "").trim();
}

export function isVisible(el: HTMLElement): boolean {
  if (el.hidden) return false;
  const win = el.ownerDocument.defaultView;
  if (!win) return true;
  for (let n: HTMLElement | null = el; n; n = n.parentElement) {
    const style = win.getComputedStyle(n);
    if (style.display === "none" || style.visibility === "hidden") return false;
  }
  return true;
}

const TEXT_KINDS = new Set<FieldKind>(["text", "email", "tel", "url", "number", "date", "month", "textarea"]);

/** Transparent or clipped away by its own style. */
export function isSeeThrough(el: HTMLElement): boolean {
  const st = el.ownerDocument.defaultView!.getComputedStyle(el);
  return Number(st.opacity) < 0.1 || /^rect\(0(px)?,? 0(px)?,? 0(px)?,? 0(px)?\)$/.test(st.clip) || /inset\((50|100)%\)/.test(st.clipPath);
}

/**
 * A text box the candidate can't actually see: transparent, a few pixels big, clipped away,
 * or placed off the page. Pages use these as honeypots (data the candidate never reviews) and
 * to slip instructions to the assistant in their labels, so they are never filled.
 * Radios, checkboxes, selects and file inputs are often visually hidden behind custom widgets
 * on purpose, so they aren't judged this way.
 */
export function isCamouflaged(el: HTMLElement): boolean {
  const win = el.ownerDocument.defaultView;
  if (!win) return false;
  for (let n: HTMLElement | null = el; n; n = n.parentElement) if (isSeeThrough(n)) return true;
  const rects = el.getClientRects(); // empty without layout (jsdom): size checks don't apply
  if (!rects.length) return false;
  const r = rects[0];
  if (r.width < 4 || r.height < 4) return true;
  return r.right + win.scrollX <= 0 || r.bottom + win.scrollY <= 0;
}

/** Hidden from assistive technology and from Tab: a trap for robots (Oracle's "honey-pot"), not a question. */
function isHoneypot(el: HTMLElement): boolean {
  return el.getAttribute("tabindex") === "-1" && el.closest('[aria-hidden="true"]') !== null;
}

function textOfIds(doc: Document, ids: string): string {
  return ids
    .split(/\s+/)
    .map((id) => doc.getElementById(id)?.textContent ?? "")
    .join(" ");
}

/** Text of a label element without the text of the controls nested inside it. */
function labelText(label: Element): string {
  const clone = label.cloneNode(true) as Element;
  clone.querySelectorAll("input,select,textarea,option").forEach((n) => n.remove());
  return squash(clone.textContent);
}

function resolveLabelRaw(el: Control): string {
  const doc = el.ownerDocument;
  const labelledBy = el.getAttribute("aria-labelledby");
  if (labelledBy) {
    const t = squash(textOfIds(doc, labelledBy));
    if (t) return t;
  }
  const aria = el.getAttribute("aria-label");
  if (aria && squash(aria)) return squash(aria);
  if (el.id) {
    const lab = doc.querySelector(`label[for="${CSS.escape(el.id)}"]`);
    if (lab) {
      const t = labelText(lab);
      if (t) return t;
    }
  }
  const wrapping = el.closest("label");
  if (wrapping) {
    const t = labelText(wrapping);
    if (t) return t;
  }
  // Table layout: label in the previous cell of the same row.
  const cell = el.closest("td,th");
  if (cell?.previousElementSibling) {
    const t = squash(cell.previousElementSibling.textContent);
    if (t) return t;
  }
  // Preceding sibling text (div/span/p) within the same parent.
  for (let sib = el.previousElementSibling; sib; sib = sib.previousElementSibling) {
    if (sib.matches("input,select,textarea,button") || sib.querySelector("input,select,textarea")) break;
    const t = squash(sib.textContent);
    if (t) return t;
  }
  const parentPrev = el.parentElement?.previousElementSibling;
  if (parentPrev && !parentPrev.querySelector("input,select,textarea")) {
    const t = squash(parentPrev.textContent);
    if (t && t.length < 120) return t;
  }
  const placeholder = el.getAttribute("placeholder");
  if (placeholder) return squash(placeholder);
  const title = el.getAttribute("title");
  if (title) return squash(title);
  return squash(el.getAttribute("name") ?? el.id ?? "");
}

/**
 * True when every control inside `box` belongs to `group`. Plain buttons, hidden inputs and the
 * hidden checkbox behind a button group (Ashby) aren't separate questions.
 */
function holdsOnly(box: Element, group: Set<Element>): boolean {
  return Array.from(box.querySelectorAll("input,select,textarea,button")).every((c) => {
    if (group.has(c)) return true;
    if (c instanceof HTMLButtonElement) return !c.hasAttribute("aria-pressed");
    return c instanceof HTMLInputElement && (c.type === "hidden" || c.style.display === "none" || c.tabIndex === -1);
  });
}

/**
 * The question a radio/checkbox/button group answers: a legend or ARIA name, else the text just
 * before the group, looked for at each level up while the container holds only this group
 * (Lever nests options in li > ul > div, with the question in a sibling div).
 */
function groupLabelRaw(first: HTMLElement, members: Element[] = [first]): string {
  const fs = first.closest("fieldset");
  const legend = fs?.querySelector("legend");
  if (legend && squash(legend.textContent)) return squash(legend.textContent);
  const group = first.closest('[role="radiogroup"],[role="group"]');
  if (group) {
    const lb = group.getAttribute("aria-labelledby");
    if (lb) return squash(textOfIds(first.ownerDocument, lb));
    const al = group.getAttribute("aria-label");
    if (al) return squash(al);
  }
  const mine = new Set<Element>(members);
  let box: Element | null = first.closest("div,p,li") ?? first.parentElement;
  for (let depth = 0; box && depth < 8 && box !== first.ownerDocument.body; depth++, box = box.parentElement) {
    if (depth > 0 && !holdsOnly(box, mine)) break;
    for (let sib = box.previousElementSibling; sib; sib = sib.previousElementSibling) {
      if (sib.querySelector("input:not([type=hidden]),select,textarea") || sib.matches("input,select,textarea")) break;
      const t = squash(sib.textContent);
      if (t) return t;
    }
  }
  return squash(first.getAttribute("name") ?? "");
}

const GENERIC_FILE_LABEL = /^(attach|upload|browse|choose( a)? file|select( a)? file|add file)$/i;

const REQUIRED_MARK = /(\s*[*✱]+\s*)+$|\s*\((required|obligatoire|pflicht\w*)\)\s*$/i;

const DATE_PART = /^(month|year|day|mm|yyyy|yy|dd)$/i;

/** Label of the group a split date input sits in ("From" for the Month box of a From date). */
function dateGroupLabel(el: Control): string {
  const group = el.parentElement?.closest('[role="group"],fieldset');
  if (!group) return "";
  const legend = group.matches("fieldset") ? group.querySelector("legend") : null;
  const named = legend ? squash(legend.textContent) : squash(textOfIds(el.ownerDocument, group.getAttribute("aria-labelledby") ?? "")) || squash(group.getAttribute("aria-label"));
  return named.replace(REQUIRED_MARK, "");
}

/** Label text as shown, minus required markers ("First name *" -> "First name"). */
export function resolveLabel(el: Control): string {
  const own = clean(resolveLabelRaw(el).replace(REQUIRED_MARK, ""));
  if (DATE_PART.test(own)) {
    const group = clean(dateGroupLabel(el));
    if (group && !DATE_PART.test(group)) return `${group} ${own}`;
  }
  return own;
}

/** True when the visible label marks the field as required ("*", "✱", "(required)"). */
export function labelMarksRequired(raw: string): boolean {
  return REQUIRED_MARK.test(raw);
}

function groupLabel(first: HTMLElement, members?: Element[]): string {
  return clean(groupLabelRaw(first, members).replace(REQUIRED_MARK, ""));
}

function sectionOf(el: Element): string {
  const legend = el.closest("fieldset")?.querySelector("legend");
  if (legend) return clean(legend.textContent);
  // Walk backwards through the document for the nearest heading.
  const doc = el.ownerDocument;
  const headings = Array.from(doc.querySelectorAll("h1,h2,h3,h4,h5,h6"));
  let best = "";
  for (const h of headings) {
    if (h.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) best = clean(h.textContent);
  }
  return best;
}

/** The legend or ARIA label of the nearest labelled group around a tick box. */
function groupOf(el: Element): string {
  for (let g = el.closest('fieldset,[role="group"]'); g; g = g.parentElement?.closest('fieldset,[role="group"]') ?? null) {
    const text = squash(g.querySelector(":scope > legend")?.textContent) || squash(textOfIds(el.ownerDocument, g.getAttribute("aria-labelledby") ?? "")) || squash(g.getAttribute("aria-label"));
    if (text) return clean(text.replace(REQUIRED_MARK, ""));
  }
  return "";
}

function kindOf(el: Control): FieldKind | null {
  if (el instanceof el.ownerDocument.defaultView!.HTMLTextAreaElement) return "textarea";
  if (el instanceof el.ownerDocument.defaultView!.HTMLSelectElement) return "select";
  const t = (el.getAttribute("type") ?? "text").toLowerCase();
  if (SKIP_INPUT_TYPES.has(t)) return null;
  switch (t) {
    case "email":
    case "tel":
    case "url":
    case "number":
    case "date":
    case "month":
    case "radio":
    case "checkbox":
    case "file":
      return t;
    default:
      return "text";
  }
}

/**
 * Describe all fillable controls in `doc`. Each control (or radio/checkbox group) gets a
 * stable `data-af-id` attribute so the filler can find it again.
 */
/** What a button in a button group stands for: its data-option, else its text. */
export function buttonValue(b: Element): string {
  return b.getAttribute("data-option") ?? clean(b.textContent);
}

/**
 * Containers of 2-6 aria-pressed buttons that answer a question: they carry data-option values
 * or sit next to the form input that stores the answer. Toolbars (Bold / Italic) don't.
 */
function buttonGroups(doc: Document): Element[] {
  const boxes = new Set<Element>();
  doc.querySelectorAll("button[aria-pressed]").forEach((b) => b.parentElement && boxes.add(b.parentElement));
  return [...boxes].filter((box) => {
    const bs = Array.from(box.querySelectorAll<HTMLButtonElement>(":scope > button[aria-pressed]"));
    if (bs.length < 2 || bs.length > 6 || bs.some((b) => b.disabled || !isVisible(b))) return false;
    return bs.every((b) => b.hasAttribute("data-option")) || Boolean(box.querySelector(":scope > input"));
  });
}

/** Labels asking for several choices. */
const MULTI_HINT = /\b(select|check|choose|tick|pick) all\b|\ball that apply\b|\b(one|1) or more\b|\bup to \d+\b|\bplusieurs\b|\btoutes? (les|celles)\b|\balle zutreffenden\b|\bmehrere\b|\bvarias?\b|\btodas? (las|los) que\b/i;

/** Search boxes inside a select2 or bootstrap-select: parts of the widget, not fields. */
const WIDGET_PARTS = ".select2-container,.select2-dropdown,.bs-searchbox";

/** A phone box holding only a dial code ("+31") hasn't been answered yet. */
const DIAL_CODE_ONLY = /^\+?\d{1,4}$/;

export function extractFields(doc: Document, attr: string = FIELD_ATTR): FieldDescriptor[] {
  const out: FieldDescriptor[] = [];
  const grouped = new Set<Element>();
  let counter = 0;
  // Ids restart at f0 on every scan: drop the previous scan's tags, or an element that is no
  // longer fillable (hidden, disabled) would share an id with a new field and be written to.
  doc.querySelectorAll(`[${attr}]`).forEach((el) => el.removeAttribute(attr));

  const widgets = findComboboxes(doc);
  const combos = widgets.filter((el) => isVisible(el) && !(el as HTMLInputElement).disabled);
  // A widget and the hidden select behind it are one field.
  const comboSet = new Set<Element | null | undefined>([...combos, ...widgets.map((el) => adapterFor(el).select?.(el))]);
  for (const el of combos) {
    const id = `f${counter++}`;
    el.setAttribute(attr, id);
    const { family, autoChoose, searchable, select } = adapterFor(el);
    const hidden = select?.(el);
    const backed = backedOptions(el);
    const options = backed ?? staticOptions(el);
    const multiple = hidden?.multiple || MULTI_HINT.test(comboLabel(el)) || Boolean(el.closest('[class*="container"]:not([class*="input-container"])')?.querySelector('[class*="is-multi"],[class*="multi-value"],[aria-multiselectable="true"]'));
    out.push({
      ...(multiple ? { multiple } : {}),
      id,
      kind: "combobox",
      label: comboLabel(el),
      name: el.getAttribute("name") ?? "",
      placeholder: el.getAttribute("placeholder") ?? "",
      autocomplete: "",
      required: el.getAttribute("aria-required") === "true" || Boolean(hidden?.required) || labelMarksRequired(comboLabel(el, true)),
      section: sectionOf(el),
      options: options ?? undefined,
      completeness: backed ? "complete" : "unknown",
      widget: { family, autoChoose, searchable },
      currentValue: displayedValue(el),
    });
  }

  // Yes/No questions made of pressed/unpressed buttons (Ashby): a choice like a radio group.
  for (const box of buttonGroups(doc)) {
    const buttons = Array.from(box.querySelectorAll<HTMLButtonElement>(":scope > button[aria-pressed]"));
    const id = `f${counter++}`;
    buttons.forEach((b) => b.setAttribute(attr, id));
    const options = buttons.map((b) => ({ value: buttonValue(b), label: clean(b.textContent) }));
    out.push({
      id,
      kind: "radio",
      label: groupLabel(buttons[0], buttons),
      name: box.querySelector("input")?.getAttribute("name") ?? "",
      placeholder: "",
      autocomplete: "",
      required: labelMarksRequired(groupLabelRaw(buttons[0], buttons)) || Boolean(box.parentElement?.querySelector('[class*="required"]')),
      section: sectionOf(box),
      options,
      currentValue: buttons.filter((b) => b.getAttribute("aria-pressed") === "true").map(buttonValue).join(","),
    });
  }

  const controls = Array.from(doc.querySelectorAll<Control>("input,textarea,select"));

  for (const el of controls) {
    if (comboSet.has(el) || el.closest(WIDGET_PARTS)) continue;
    const kind = kindOf(el);
    if (!kind) continue;
    if (el.disabled || (el as HTMLInputElement).readOnly) continue;
    if (kind !== "file" && !isVisible(el)) continue;
    if (TEXT_KINDS.has(kind) && (isCamouflaged(el) || isHoneypot(el))) continue;

    if (kind === "radio" || kind === "checkbox") {
      const input = el as HTMLInputElement;
      const name = input.name;
      if (grouped.has(input)) continue;
      // Unnamed radios belong together only inside the same fieldset or ARIA group.
      const box = name ? doc : input.closest('fieldset,[role="radiogroup"],[role="group"]');
      const group = name
        ? Array.from(doc.querySelectorAll<HTMLInputElement>(`input[type="${kind}"][name="${CSS.escape(name)}"]`))
        : kind === "radio" && box
          ? Array.from(box.querySelectorAll<HTMLInputElement>('input[type="radio"]:not([name])'))
          : [input];
      if (kind === "radio" || group.length > 1) {
        group.forEach((g) => grouped.add(g));
        const id = `f${counter++}`;
        group.forEach((g) => g.setAttribute(attr, id));
        out.push({
          id,
          kind: kind === "radio" ? "radio" : "checkboxGroup",
          label: groupLabel(input, group),
          name,
          placeholder: "",
          autocomplete: "",
          required: group.some((g) => g.required || g.getAttribute("aria-required") === "true") || labelMarksRequired(groupLabelRaw(input, group)),
          section: sectionOf(input),
          options: group.map((g) => ({ value: g.value, label: resolveLabel(g) })),
          currentValue: group
            .filter((g) => g.checked)
            .map((g) => g.value)
            .join(","),
        });
        continue;
      }
    }

    const id = `f${counter++}`;
    el.setAttribute(attr, id);
    const desc: FieldDescriptor = {
      id,
      kind,
      label: resolveLabel(el),
      name: el.getAttribute("name") ?? "",
      placeholder: el.getAttribute("placeholder") ?? "",
      autocomplete: el.getAttribute("autocomplete") ?? "",
      required: el.required || el.getAttribute("aria-required") === "true" || labelMarksRequired(resolveLabelRaw(el)),
      section: sectionOf(el),
      currentValue: kind === "checkbox" ? ((el as HTMLInputElement).checked ? "true" : "") : kind === "file" ? "" : el.value,
    };
    const around = kind === "checkbox" ? groupOf(el) : "";
    if (around) desc.group = around;
    // Greenhouse: the file input's own label is the button text ("Attach"); the group says what to attach.
    if (kind === "file" && GENERIC_FILE_LABEL.test(desc.label)) {
      const g = el.closest('[role="group"]');
      const named = g && clean((squash(textOfIds(doc, g.getAttribute("aria-labelledby") ?? "")) || squash(g.getAttribute("aria-label"))).replace(REQUIRED_MARK, ""));
      if (named) desc.label = named;
    }
    if ((kind === "tel" || /phone|mobile|t[eé]l[eé]phone/i.test(`${desc.label} ${desc.name}`)) && DIAL_CODE_ONLY.test(desc.currentValue.trim())) desc.currentValue = "";
    if (kind === "text" && isTypeahead(el)) desc.typeahead = true;
    const max = (el as HTMLInputElement | HTMLTextAreaElement).maxLength;
    if ((kind === "text" || kind === "textarea") && max > 0) desc.maxLength = max;
    if (kind === "select") {
      desc.options = Array.from((el as HTMLSelectElement).options).map((o) => ({
        value: o.value,
        label: clean(o.textContent),
      }));
      const sel = el as HTMLSelectElement;
      const selected = sel.options[sel.selectedIndex];
      // A placeholder option ("Select...", value "") counts as blank.
      desc.currentValue = selected && selected.value ? selected.value : "";
    }
    out.push(desc);
  }
  for (const f of out) asRead.set(f, shownBy(f, findElements(doc, f.id, attr)));
  return out;
}

// What a field shows

const asRead = new WeakMap<FieldDescriptor, string>();
/** What the field showed when it was read. */
export const shownAtRead = (f: FieldDescriptor) => asRead.get(f);

/** Radio-like control: a real input, or a button of an aria-pressed group (Ashby Yes/No). */
export const isOn = (e: HTMLElement) => (e.tagName === "BUTTON" ? e.getAttribute("aria-pressed") === "true" : (e as HTMLInputElement).checked);

/** The option a radio-like control stands for now. */
const optionOf = (e: HTMLElement): FieldOption => (e.tagName === "BUTTON" ? { value: buttonValue(e as HTMLButtonElement), label: clean(e.textContent) } : { value: (e as HTMLInputElement).value, label: resolveLabel(e as HTMLInputElement) });

const sameOption = (a: FieldOption, b: FieldOption) => a.value === b.value && (norm(a.label) ? norm(a.label) === norm(b.label) : a.label === b.label);

/** The control of a group that stands for `option` now; null when the group isn't the one that was read. */
export function controlFor(f: FieldDescriptor, els: HTMLElement[], option: FieldOption): HTMLElement | null {
  if (els.length !== f.options?.length) return null;
  const standing = els.filter((e) => sameOption(optionOf(e), option));
  const there = els[f.options.indexOf(option)];
  return standing.includes(there) ? there : standing.length === 1 ? standing[0] : null;
}

/** The place of `option` in a native select now; -1 when it isn't there any more, or more than once. */
export function indexInSelect(f: FieldDescriptor, select: HTMLSelectElement, option: FieldOption): number {
  const stands = Array.from(select.options, (o) => !o.disabled && sameOption({ value: o.value, label: clean(o.textContent) }, option));
  const at = f.options!.indexOf(option);
  return stands[at] ? at : stands.filter(Boolean).length === 1 ? stands.indexOf(true) : -1;
}

/** Labels of what is ticked in a group. */
export function tickedLabels(f: FieldDescriptor, els: HTMLElement[]): string[] {
  return els.filter(isOn).map((e) => {
    const now = optionOf(e);
    return f.options?.find((o) => sameOption(o, now))?.label ?? now.label;
  });
}

/** What a field displays as its answer, as text ("" when blank). */
export function shownBy(f: FieldDescriptor, els: HTMLElement[]): string {
  switch (f.kind) {
    case "file":
      return "";
    case "combobox":
      return displayedValue(els[0]);
    case "select": {
      const option = (els[0] as HTMLSelectElement).selectedOptions[0];
      return option?.value ? clean(option.textContent) : "";
    }
    case "radio":
    case "checkboxGroup":
      return tickedLabels(f, els).join(", ");
    case "checkbox":
      return isOn(els[0]) ? "ticked" : "";
    default:
      return (els[0] as HTMLInputElement).value;
  }
}

export function findElements(doc: Document, fieldId: string, attr: string = FIELD_ATTR): HTMLElement[] {
  return Array.from(doc.querySelectorAll<HTMLElement>(`[${attr}="${fieldId}"]`));
}
