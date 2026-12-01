import type { FieldOption } from "./fields.ts";

/**
 * The dropdown families found on application forms. An adapter says how to recognise a widget,
 * open and close it, and read its value; the choice engine (choice.ts) does everything else.
 */
export type Family = "native" | "workday-list" | "workday-search" | "successfactors" | "react-select" | "aria" | "typeahead";

export interface Adapter {
  family: Family;
  /** False: the engine doesn't choose in this kind of list yet, the candidate does. */
  autoChoose: boolean;
  /** Its list can be searched by typing. */
  searchable: boolean;
  /** The element holding this widget and no other. */
  root(el: HTMLElement): HTMLElement;
  open(el: HTMLElement): void;
  close(el: HTMLElement): void;
  /** The proven choice, "" when none. */
  committed(el: HTMLElement): string;
  /** The proven choices one by one, where a widget can hold several. */
  choices?(el: HTMLElement): string[];
  /** What the widget in front of a hidden select displays as chosen. */
  visible?(el: HTMLElement): string[];
  /** True while its list may hold more options than its pages show (`list` is every element under the list's id). */
  more?(list: HTMLElement[]): boolean;
  /** The hidden native select behind the widget. */
  select?(el: HTMLElement): HTMLSelectElement | null;
}

const LISTBOX_BUTTON = 'button[aria-haspopup="listbox"],[role="button"][aria-haspopup="listbox"]';
const WORKDAY_SEARCH = 'input[data-uxi-widget-type="selectinput"],[data-uxi-widget-type="selectinput"] input,input[data-automation-id="searchBox"]';
const SUCCESSFACTORS = 'input.rcmpaginatedselectinput,input[role="combobox"][aria-controls$=":_listSelect"]';
const COMBO_SELECTOR = ['input[role="combobox"]', '[role="combobox"]:not(select):not(input)', 'input[aria-autocomplete="list"]', WORKDAY_SEARCH, LISTBOX_BUTTON].join(",");
/** Search boxes inside an open menu: part of a widget, not a widget. */
const MENU_SEARCH = ".select2-dropdown,.select2-drop,.bs-searchbox";
/** Results lists that make a text box a typeahead. */
export const TYPEAHEAD_LIST = '.dropdown-results,.pac-container,[class*="autocomplete-results"],[class*="suggestions"],[class*="typeahead"]';

const PLACEHOLDER_RE =
  /^((please|bitte|veuillez|por favor|per favore)\s+)?(select|choose|pick|sélectionner|sélectionnez|choisir|choisissez|wählen|auswählen|seleccionar|seleccione|selecciona|elegir|elija|seleziona|selezionare|scegli|selecteer|kies|selecione|selecionar|escolha)( one| an option| une option| une valeur| una opción| una opcion| uma opção| uma opcao| un'opzione| una opzione| een optie| eine option)?(\s*\.\.\.|…)?\.*$|^-+$|^no selection$/i;
const SEARCH_HINT = /^(search|rechercher|suchen|buscar|cerca|zoeken|pesquisar)$/i;
export const isPlaceholder = (text: string) => PLACEHOLDER_RE.test(text) || SEARCH_HINT.test(text);
/** In a list, "Search" can be an answer ("How did you hear about us?"); in a box it is a hint. */
export const isPlaceholderOption = (text: string) => PLACEHOLDER_RE.test(text);

/** Options of a list, in any family. Pills of chosen values look like options and never are. */
export const OPTION = '[role="option"],[data-automation-id="promptOption"]';
const PILL = '[data-automation-id="selectedItem"],[data-automation-id="selectedItemList"],.select2-selection__choice';
export const isPill = (option: Element) => Boolean(option.closest(PILL));
export const isDisabledOption = (o: Element) =>
  o.getAttribute("aria-disabled") === "true" || o.hasAttribute("disabled") || (o.hasAttribute("data-disabled") && o.getAttribute("data-disabled") !== "false");

const squash = (s: string | null | undefined) => (s ?? "").replace(/[\u200b-\u200f\ufeff]/g, "").replace(/\s+/g, " ").trim();
export const cleanText = (s: string | null | undefined) => squash(s).replace(/[*✱:]+\s*$/, "").trim();

const isInput = (el: Element): el is HTMLInputElement => el.tagName === "INPUT";

export function findComboboxes(doc: Document): HTMLElement[] {
  const found = Array.from(doc.querySelectorAll<HTMLElement>(COMBO_SELECTOR)).filter((el) => !el.closest(MENU_SEARCH));
  // A widget may expose role=combobox on both a wrapper and its input (react-select, select2), or
  // have a button that opens the input's list (Headless UI, React Aria): keep the input.
  return found.filter((el) => isInput(el) || !((el.querySelector("input") && found.some((o) => o !== el && el.contains(o))) || found.some((o) => isToggleOf(el, o))));
}

// Reaching the widget

const CONTROLS = `input:not([type="hidden"]),select,textarea,${COMBO_SELECTOR}`;

/** Ids of what labels a control, other than itself. */
function labelIds(el: Element): string[] {
  const byRef = (el.getAttribute("aria-labelledby") ?? "").split(/\s+/).filter((id) => id && id !== el.id);
  const own = el.id ? Array.from(el.ownerDocument.querySelectorAll(`label[for="${CSS.escape(el.id)}"]`), (l) => l.id).filter(Boolean) : [];
  return [...byRef, ...own];
}

/**
 * True when `button` surely only opens the list of `input`: next to it with no other control around,
 * showing no value, and either naming the same list or having no label of its own. When in doubt
 * it is a question of its own: a field listed twice does less harm than one never shown.
 */
function isToggleOf(button: Element, input: Element): boolean {
  if (!isInput(input) || !button.matches(LISTBOX_BUTTON) || button.getAttribute("role") === "combobox") return false;
  if (/[\p{L}\p{N}]/u.test(cleanText(button.textContent))) return false;
  if (button.id && button.ownerDocument.querySelector(`label[for="${CSS.escape(button.id)}"]`)) return false;
  let box = button.parentElement;
  for (let i = 0; box && i < 2 && !box.contains(input); i++) box = box.parentElement;
  if (!box?.contains(input) || !Array.from(box.querySelectorAll(CONTROLS)).every((c) => c === button || c === input || c.contains(input))) return false;
  const theirs = namedIds(input);
  const own = namedIds(button);
  if (own.some((id) => theirs.includes(id))) return true;
  if (own.length && theirs.length) return false;
  const shared = labelIds(input);
  const labelled = button.hasAttribute("aria-labelledby") ? !labelIds(button).every((id) => shared.includes(id)) : button.hasAttribute("aria-label");
  return button.parentElement === input.parentElement && !labelled;
}

/** True when every control inside `box` is part of this widget. */
function holdsOnly(box: Element, el: HTMLElement): boolean {
  return Array.from(box.querySelectorAll(CONTROLS)).every((c) => c === el || c.contains(el) || el.contains(c) || isToggleOf(c, el));
}

/** The largest nearby box (two levels up at most) that holds this widget and no other control. */
function ownBox(el: HTMLElement): HTMLElement {
  let box = el;
  for (let i = 0; i < 2; i++) {
    const up = box.parentElement;
    if (!up || up.matches('body,form,fieldset,dialog,[role="dialog"]') || !holdsOnly(up, el)) break;
    box = up;
  }
  return box;
}

const VALUE_PARTS = '[class*="single-value"],[class*="singleValue"],[class*="multi-value"],[class*="multiValue"],[class*="value-container"],[class*="ValueContainer"],[class*="placeholder"]';

/** react-select: the box around its control (the menu opens inside it unless it is portaled). */
function reactSelectBox(el: HTMLElement): HTMLElement | null {
  if (!isInput(el)) return null;
  const control = el.parentElement?.closest<HTMLElement>('[class*="__control"],[class*="-control"]');
  if (control?.querySelector(VALUE_PARTS) && holdsOnly(control, el)) return control.parentElement && holdsOnly(control.parentElement, el) ? control.parentElement : control;
  const box = el.parentElement?.closest<HTMLElement>('[class*="container"]:not([class*="input-container"])');
  return box?.querySelector(VALUE_PARTS) && holdsOnly(box, el) ? box : null;
}

const select2Box = (el: HTMLElement) => el.closest<HTMLElement>(".select2-container");
const bootstrapBox = (el: HTMLElement) => el.closest<HTMLElement>(".bootstrap-select");

/** select2 v4 and bootstrap-select keep their value in a hidden select. */
function backingSelect(el: HTMLElement): HTMLSelectElement | null {
  const before = select2Box(el)?.previousElementSibling;
  if (before?.matches("select.select2-hidden-accessible")) return before as HTMLSelectElement;
  const box = bootstrapBox(el);
  if (!box) return null;
  const byId = el.ownerDocument.getElementById(el.getAttribute("data-id") ?? "");
  return box.querySelector("select") ?? (byId?.tagName === "SELECT" ? (byId as HTMLSelectElement) : null);
}

/** Choosable options of a native select: enabled, with a value and a real label. */
export function selectOptions(select: HTMLSelectElement): Array<{ value: string; label: string; selected: boolean }> {
  return Array.from(select.options)
    .filter((o) => !o.disabled && !(o.parentElement as HTMLOptGroupElement | null)?.disabled)
    .map((o) => ({ value: o.value, label: cleanText(o.textContent), selected: o.selected }))
    .filter((o) => o.value !== "" && o.label && !isPlaceholderOption(o.label));
}

/** Options of a select2 or bootstrap-select, when its hidden select holds them all. */
export function backedOptions(el: HTMLElement): FieldOption[] | null {
  const select = backingSelect(el);
  const options = select ? selectOptions(select) : [];
  // Only the chosen ones: the rest are fetched when the list opens.
  return options.some((o) => !o.selected) ? options.map(({ value, label }) => ({ value, label })) : null;
}

/**
 * Options listed in the DOM before opening (ARIA comboboxes often render them hidden). Good enough
 * to suggest from; what the widget really offers is only known by reading it open.
 */
export function staticOptions(el: HTMLElement): FieldOption[] | null {
  const opts = namedIds(el)
    .flatMap((id) => elementsById(el.ownerDocument, id))
    .flatMap((list) => Array.from(list.querySelectorAll(OPTION)))
    .filter((o) => !isPill(o) && !isDisabledOption(o))
    .map((o) => cleanText(o.textContent))
    .filter((t) => t && !isPlaceholderOption(t));
  return opts.length ? opts.map((t) => ({ value: t, label: t })) : null;
}

/** Ids this widget gives its list. The select2 search box leaves naming it to its wrapper. */
export function namedIds(el: Element): string[] {
  const from = [el, el.parentElement?.closest('[role="combobox"]')];
  return [...new Set(from.flatMap((n) => [n?.getAttribute("aria-controls"), n?.getAttribute("aria-owns")].flatMap((v) => (v ?? "").split(/\s+/).filter(Boolean))))];
}

/** Every element carrying an id: SuccessFactors repeats the list's. */
export const elementsById = (doc: Document, id: string) => Array.from(doc.querySelectorAll<HTMLElement>(`[id="${CSS.escape(id)}"]`));

// Events

export function fire(el: Element, ...types: string[]) {
  const win = el.ownerDocument.defaultView!;
  for (const type of types) {
    const Ctor = type.startsWith("pointer") && "PointerEvent" in win ? (win as unknown as { PointerEvent: typeof MouseEvent }).PointerEvent : win.MouseEvent;
    el.dispatchEvent(new Ctor(type, { bubbles: true, cancelable: true, button: 0 }));
  }
}

const KEY_CODES: Record<string, number> = { Escape: 27, Enter: 13 };

/** A key press. SuccessFactors reads `keyCode`, so it is set too. */
export function pressKey(el: Element, key: string) {
  const win = el.ownerDocument.defaultView!;
  const init = { key, code: key, keyCode: KEY_CODES[key], which: KEY_CODES[key], bubbles: true, cancelable: true };
  for (const type of ["keydown", "keyup"]) el.dispatchEvent(new win.KeyboardEvent(type, init));
}

/** Type into a search box: native setter + `input` only (no change/blur, which would close it). */
export function typeText(el: HTMLInputElement, text: string) {
  const win = el.ownerDocument.defaultView!;
  const setter = Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, "value")?.set;
  if (setter) setter.call(el, text);
  else el.value = text;
  el.dispatchEvent(new win.Event("input", { bubbles: true }));
}

function openAt(el: HTMLElement, at: HTMLElement) {
  el.scrollIntoView?.({ block: "center" });
  fire(at, "pointerdown", "mousedown");
  el.focus();
  fire(at, "pointerup", "mouseup", "click");
}

// Values

const CHIP = '[data-automation-id="selectedItem"],[class*="single-value"],[class*="singleValue"],[class*="multi-value__label"],[class*="multiValue"] [class*="label"]';
const chipTexts = (root: HTMLElement) => Array.from(root.querySelectorAll(CHIP), (c) => cleanText(c.textContent)).filter(Boolean);
const chips = (root: HTMLElement) => chipTexts(root).join(", ");
const real = (text: string) => (isPlaceholder(text) ? "" : text);

/** Text of a widget that isn't an input (a button, or a box showing the choice). */
const ownText = (el: HTMLElement) => cleanText(el.textContent) || cleanText(el.querySelector("input")?.value);

/** Labels the engine, or the candidate, was seen choosing: the only proof an ARIA input gives. */
const chosen = new WeakMap<HTMLElement, string>();
export function noteChosen(el: HTMLElement, label: string): void {
  chosen.set(el, cleanText(label));
}
/** The label noted last. */
export const chosenLabel = (el: HTMLElement) => chosen.get(el) ?? "";
function notedValue(el: HTMLElement): string {
  const label = chosen.get(el);
  return label && isInput(el) && cleanText(el.value) === label ? label : "";
}

/** Widgets whose own list was seen offering an enabled empty option ("Select One" that can be clicked): a way back to blank. */
const emptyOption = new WeakSet<HTMLElement>();
/** What a widget's own list offered, every row: whether one is an enabled empty option. */
export function noteOffer(el: HTMLElement, rows: HTMLElement[]): void {
  if (rows.some((r) => !isDisabledOption(r) && isPlaceholderOption(cleanText(r.textContent)))) emptyOption.add(el);
  else emptyOption.delete(el);
}
export const offersEmptyOption = (el: HTMLElement) => emptyOption.has(el);

// Adapters

const shared = {
  autoChoose: true,
  root: ownBox,
  open: (el: HTMLElement) => openAt(el, el),
  close: (el: HTMLElement) => pressKey(el, "Escape"),
};

const nativeChoices = (el: HTMLElement) =>
  selectOptions(backingSelect(el)!)
    .filter((o) => o.selected)
    .map((o) => o.label);

/** The choices a select2 or bootstrap-select displays. */
function shownInFront(el: HTMLElement): string[] {
  const text = (n: Element | null) => cleanText(cleanText(n?.textContent).replace(/^[×✕✖]\s*|\s*[×✕✖]$/g, ""));
  const box = select2Box(el) ?? bootstrapBox(el) ?? el;
  const several = backingSelect(el)?.multiple;
  if (several && select2Box(el)) return Array.from(box.querySelectorAll(".select2-selection__choice"), text);
  const shown = text(box.querySelector(".select2-selection__rendered,.filter-option-inner-inner,.filter-option") ?? el);
  return several ? shown.split(/\s*,\s*/) : [shown];
}

const native = {
  ...shared,
  family: "native" as const,
  root: (el: HTMLElement) => select2Box(el) ?? bootstrapBox(el) ?? ownBox(el),
  select: backingSelect,
  committed: (el: HTMLElement) => nativeChoices(el).join(", "),
  choices: nativeChoices,
  visible: shownInFront,
};

const workdayList = {
  ...shared,
  family: "workday-list" as const,
  // Workday's button holds the chosen option's id in `value`: present and empty means nothing is chosen.
  committed: (el: HTMLElement) => (el.getAttribute("value") === "" ? "" : real(ownText(el))),
};

const workdaySearch = {
  ...shared,
  family: "workday-search" as const,
  root: (el: HTMLElement) => el.closest<HTMLElement>('[data-automation-id="multiSelectContainer"],[data-uxi-widget-type="multiselect"]') ?? el.parentElement?.closest<HTMLElement>('[data-uxi-widget-type="selectinput"]') ?? ownBox(el),
  committed(el: HTMLElement) {
    return chips(this.root(el));
  },
  choices(el: HTMLElement) {
    return chipTexts(this.root(el));
  },
};

/** SuccessFactors serves its options a hundred to a page. */
const SF_PAGE = 100;

/** The hidden input SuccessFactors keeps a choice in: `tor__f<field>`, beside `#picklist_<field>`. */
function storedInput(el: HTMLElement): HTMLInputElement | null {
  const box = el.closest<HTMLElement>('[id^="picklist_"]');
  if (!box) return null;
  const name = `tor__f${box.id.slice("picklist_".length)}`;
  return (Array.from(box.parentElement?.children ?? []).find((n) => n.matches(`input[type="hidden"][name="${CSS.escape(name)}"]`)) as HTMLInputElement | undefined) ?? null;
}

const successFactors = {
  ...shared,
  family: "successfactors" as const,
  root: (el: HTMLElement) => el.closest<HTMLElement>('[id^="picklist_"],.paginatedPicklistContainer') ?? ownBox(el),
  // Its box shows typed text exactly like a choice (recorded): the stored value proves one, and
  // the title names it, as long as the box still shows that title.
  committed(el: HTMLElement) {
    const input = el as HTMLInputElement;
    if (!storedInput(el)?.value.trim() || input.value !== input.title) return "";
    const label = cleanText(input.title);
    return isPlaceholderOption(label) ? "" : label;
  },
  // Every page is a list under the same id; a full last page may not be the last (recorded).
  more: (list: HTMLElement[]) => !list.length || list[list.length - 1].querySelectorAll(OPTION).length >= SF_PAGE,
};

const reactSelect = {
  ...shared,
  family: "react-select" as const,
  root: (el: HTMLElement) => reactSelectBox(el)!,
  open: (el: HTMLElement) => openAt(el, el.parentElement!.closest<HTMLElement>('[class*="control"]') ?? el),
  committed: (el: HTMLElement) => chips(reactSelectBox(el)!),
  choices: (el: HTMLElement) => chipTexts(reactSelectBox(el)!),
};

const aria = {
  ...shared,
  family: "aria" as const,
  committed: (el: HTMLElement) => (isInput(el) ? notedValue(el) : real(ownText(el))),
};

const typeahead = { ...aria, family: "typeahead" as const };

export function adapterFor(el: HTMLElement): Adapter {
  const kind = backingSelect(el)
    ? native
    : el.matches(WORKDAY_SEARCH)
      ? workdaySearch
      : el.matches(SUCCESSFACTORS)
        ? successFactors
        : el.matches(LISTBOX_BUTTON) && el.getAttribute("role") !== "combobox"
          ? workdayList
          : reactSelectBox(el)
            ? reactSelect
            : isTypeahead(el)
              ? typeahead
              : aria;
  const adapter: Adapter = { ...kind, searchable: isInput(el) };
  // A SuccessFactors list without its stored value has nothing to prove a choice by.
  if (kind === successFactors) adapter.autoChoose = storedInput(el) !== null;
  return adapter;
}

/** A text box backed by a results list (location pickers). */
export function isTypeahead(el: HTMLElement): boolean {
  return isInput(el) && !el.matches(COMBO_SELECTOR) && Boolean(el.parentElement?.querySelector(TYPEAHEAD_LIST));
}

/** Any text the widget shows, chosen or typed ("" when blank or a placeholder). */
export function displayedValue(el: HTMLElement): string {
  const a = adapterFor(el);
  if (a.family === "native") return a.committed(el);
  if (!isInput(el)) return real(ownText(el));
  return real(chips(a.root(el)) || cleanText(el.value));
}

/** A proven choice only: what verifying and answer capture may trust. */
export function committedValue(el: HTMLElement): string {
  return adapterFor(el).committed(el);
}

/** The proven choices, one by one. */
export function committedChoices(el: HTMLElement): string[] {
  const a = adapterFor(el);
  return a.choices?.(el) ?? [a.committed(el)].filter(Boolean);
}

// Labels

/** Text of `node` without the widget sitting inside it (its value and its options). */
function textAround(node: Element, widget: HTMLElement): string {
  if (!node.contains(widget)) return node.textContent ?? "";
  const walk = node.ownerDocument.createTreeWalker(node, 4 /* text */);
  let out = "";
  for (let t = walk.nextNode(); t; t = walk.nextNode()) {
    if (!widget.contains(t) && !t.parentElement?.closest('select,script,style,[role="listbox"]')) out += t.textContent;
  }
  return out;
}

function labelFor(id: string, el: HTMLElement): string {
  const lab = id ? el.ownerDocument.querySelector(`label[for="${CSS.escape(id)}"]`) : null;
  return lab ? textAround(lab, el) : "";
}

/** Where the label comes from; `mixed` when the value may be part of it. */
function labelSource(el: HTMLElement): { text: string; mixed: boolean } {
  const doc = el.ownerDocument;
  const select = backingSelect(el);
  if (select) {
    const own = labelFor(select.id, el);
    if (squash(own)) return { text: own, mixed: false };
  }
  const ids = (el.getAttribute("aria-labelledby") ?? "").split(/\s+/).filter((id) => id && id !== el.id);
  const byIds = ids
    .map((id) => doc.getElementById(id))
    .filter((n): n is HTMLElement => n !== null && !el.contains(n))
    .map((n) => textAround(n, el))
    .join(" ");
  if (squash(byIds)) return { text: byIds, mixed: false };
  const ariaLabel = el.getAttribute("aria-label");
  if (squash(ariaLabel)) return { text: ariaLabel!, mixed: true };
  const own = labelFor(el.id, el);
  if (squash(own)) return { text: own, mixed: false };
  // Walk up a few levels looking for a preceding label-ish sibling.
  const shown = displayedValue(el);
  let node: HTMLElement | null = el;
  for (let depth = 0; node && depth < 4; depth++, node = node.parentElement) {
    for (let sib = node.previousElementSibling; sib; sib = sib.previousElementSibling) {
      if (sib === select || sib.matches("script,style")) continue;
      if (sib.matches("select") || sib.querySelector("input,select,textarea,button")) break;
      const t = cleanText(sib.textContent);
      // The widget's own value or placeholder isn't its question.
      if (t && t.length < 160 && t !== shown && !isPlaceholder(t)) return { text: sib.textContent!, mixed: false };
    }
  }
  return { text: el.getAttribute("placeholder") || el.getAttribute("name") || "", mixed: false };
}

const REQUIRED_WORD = /\s+(Required|Obligatoire|Requis|Erforderlich|Pflichtfeld|Obligatorio|Requerido|Obbligatorio|Richiesto|Verplicht|Vereist|Obrigatório|Necessário)$/;

/** Workday reads the value and "Required" out in its label: "Prefix Select One Required". */
function dropValue(text: string, el: HTMLElement): { text: string; required: boolean } {
  const whole = cleanText(text);
  const head = whole.replace(REQUIRED_WORD, "");
  const values = [isInput(el) ? displayedValue(el) : cleanText(el.textContent), "Select One"].filter(Boolean);
  for (const t of new Set([head, whole])) {
    const value = values.find((v) => t.endsWith(` ${v}`));
    if (value) return { text: cleanText(t.slice(0, -value.length)), required: t !== whole };
  }
  // Nothing chosen and nothing shown: the plain label says whether "Required" is an addition.
  if (head !== whole && cleanText(labelFor(el.id, el)) === head) return { text: head, required: true };
  return { text: whole, required: false };
}

/** Label of a custom dropdown; `raw` keeps required markers ("Country*", "Prefix (required)"). */
export function comboLabel(el: HTMLElement, raw = false): string {
  const { text, mixed } = labelSource(el);
  if (!mixed) return raw ? squash(text) : cleanText(text);
  const { text: label, required } = dropValue(text, el);
  if (!raw) return label;
  return required ? `${label} (required)` : label === cleanText(text) ? squash(text) : label;
}
