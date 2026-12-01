/**
 * Dropdown widgets for tests: they keep their own state, open and close late, and name their
 * list (or don't) the way real ones do. Reusable for reading, choosing and undoing.
 */
export interface FakeOptions {
  label?: string;
  options?: string[];
  /** Time between the opening click and the list (the list comes even if Escape was sent before). */
  delayMs?: number;
  /** "before": aria-controls is set from the start; "open": set when the list opens; "missing": names an id that never exists. */
  named?: false | "before" | "open" | "missing";
  /** What closes the list. Script blur() is only obeyed when listed. */
  closes?: Array<"escape" | "outside" | "blur" | "toggle">;
  /** The list is two elements with the same id, each holding half the options. */
  duplicateId?: boolean;
  /** Only some rows are in the DOM, absolutely positioned. */
  virtualized?: boolean;
  /** aria-setsize put on each option. */
  setsize?: number;
  /** The list is rendered inside the widget instead of at the end of the body. */
  inside?: boolean;
  /** A button instead of an input. */
  button?: boolean;
  /** The list's role=listbox is left out (options only). */
  bare?: boolean;
  /** Options added one batch at a time, this long apart (a list that keeps changing). */
  growMs?: number;
  /** Text the input holds from the start. */
  text?: string;
  /** Labels of options that are aria-disabled. */
  disabled?: string[];
  /** Keeps aria-expanded at this value whatever happens (it is never evidence). */
  expanded?: "true" | "false";
  /** Two lists open at once. */
  twin?: boolean;
  /** Opening writes this into the input. */
  autofill?: string;
  /** Escape with no list open clears the input, as the ARIA combobox pattern allows. */
  escapeClears?: boolean;
  /** Typing filters the list ("filter"), or is the only thing that shows it ("only"). */
  search?: "filter" | "only";
  /** A click on an option changes nothing and leaves the list open. */
  ignoresClick?: boolean;
  /** The choice is dropped this long after the widget loses the focus. */
  revertsMs?: number;
  /** A choice makes the page replace the widget: by one showing the choice, by a blank one, or by nothing. */
  replaces?: "same" | "blank" | "gone";
  /** The widget's name attribute. */
  name?: string;
  /** Runs when an option was chosen. */
  onPick?: (label: string) => void;
}

export interface Fake {
  el: HTMLElement;
  box: HTMLElement;
  /** Times the widget was opened, and options clicked, so far. */
  opens: number;
  picks: string[];
  /** Text the input held from the start. */
  text: string;
  value: string;
  /** Open list elements of this widget. */
  lists: HTMLElement[];
  /** Open the list at once, as the candidate would. */
  openNow(): void;
}

let uid = 0;

/** Every fake mounted since the list was last emptied. */
export const fakes: Fake[] = [];

export function mountFake(o: FakeOptions = {}, mount: HTMLElement = document.body): Fake {
  const n = ++uid;
  const { options: all = ["Yes", "No"], delayMs = 0, named = false, closes = ["escape", "outside"], label = `Question ${n}` } = o;
  const listId = `fake-list-${n}`;
  const box = document.createElement("div");
  box.className = "fake-field";
  const lab = Object.assign(document.createElement("label"), { htmlFor: `fake-${n}`, textContent: label });
  const widget = document.createElement("div");
  const el: HTMLElement = document.createElement(o.button ? "button" : "input");
  el.id = `fake-${n}`;
  if (o.button) {
    (el as HTMLButtonElement).type = "button";
    el.setAttribute("aria-haspopup", "listbox");
    el.textContent = "Select One";
  } else {
    el.setAttribute("role", "combobox");
    (el as HTMLInputElement).value = o.text ?? "";
  }
  el.setAttribute("aria-expanded", o.expanded ?? "false");
  if (o.name) el.setAttribute("name", o.name);
  if (named === "before") el.setAttribute("aria-controls", listId);
  if (named === "missing") el.setAttribute("aria-controls", `${listId}-missing`);
  widget.append(el);
  box.append(lab, widget);
  mount.append(box);

  const fake: Fake = { el, box, opens: 0, picks: [], text: o.text ?? "", value: "", lists: [], openNow: () => show() };

  const row = (text: string, i: number) => {
    const opt = Object.assign(document.createElement("div"), { textContent: text });
    opt.setAttribute("role", "option");
    if (o.setsize !== undefined) opt.setAttribute("aria-setsize", String(o.setsize));
    if (o.disabled?.includes(text)) opt.setAttribute("aria-disabled", "true");
    if (o.virtualized) Object.assign(opt.style, { position: "absolute", top: `${i * 30}px` });
    opt.addEventListener("click", () => {
      fake.picks.push(text);
      if (o.disabled?.includes(text)) return;
      if (o.ignoresClick) return;
      fake.value = text;
      if (o.button) el.textContent = text;
      else (el as HTMLInputElement).value = text;
      hide();
      if (o.replaces) replace();
      o.onPick?.(text);
    });
    return opt;
  };
  /** The page draws the field again: the old element is gone. */
  function replace() {
    const copy = el.cloneNode(true) as HTMLElement;
    copy.getAttributeNames().filter((a) => a.startsWith("data-af-")).forEach((a) => copy.removeAttribute(a));
    if (copy instanceof HTMLInputElement) copy.value = o.replaces === "blank" ? "" : (el as HTMLInputElement).value;
    else if (o.replaces === "blank") copy.textContent = "Select One";
    if (o.replaces === "gone") el.remove();
    else el.replaceWith(copy);
  }
  const makeList = (id: string, texts: string[]) => {
    const list = document.createElement("div");
    if (!o.bare) list.setAttribute("role", "listbox");
    if (id) list.id = id;
    list.append(...texts.map(row));
    (o.inside ? widget : document.body).append(list);
    fake.lists.push(list);
    return list;
  };
  function hide() {
    fake.lists.forEach((l) => l.remove());
    fake.lists = [];
    if (!o.expanded) el.setAttribute("aria-expanded", "false");
    if (named === "open") el.removeAttribute("aria-controls");
  }
  function show() {
    if (fake.lists.length || !el.isConnected) return;
    const id = named === "before" || named === "open" ? listId : "";
    if (named === "open") el.setAttribute("aria-controls", listId);
    if (!o.expanded) el.setAttribute("aria-expanded", "true");
    const query = o.search ? (el as HTMLInputElement).value.trim().toLowerCase() : "";
    const options = all.filter((t) => t.toLowerCase().includes(query));
    const half = Math.ceil(options.length / 2);
    if (o.duplicateId) [options.slice(0, half), options.slice(half)].forEach((part) => makeList(listId, part));
    else if (o.growMs) {
      const list = makeList(id, options.slice(0, 1));
      options.slice(1).forEach((t, i) => setTimeout(() => list.isConnected && list.append(row(t, i + 1)), o.growMs! * (i + 1)));
    } else makeList(id, o.virtualized ? options.slice(0, half) : options);
    if (o.twin) makeList("", ["Other 1", "Other 2"]);
    if (o.autofill) (el as HTMLInputElement).value = o.autofill;
  }
  el.addEventListener("click", () => {
    if (o.button && fake.lists.length) {
      if (closes.includes("toggle")) hide();
      return;
    }
    fake.opens++;
    if (o.search === "only") return;
    if (delayMs) setTimeout(show, delayMs);
    else show();
  });
  // Only keyCode is read, as SuccessFactors does.
  el.addEventListener("keydown", (e) => {
    if (e.keyCode !== 27) return;
    if (o.escapeClears && !fake.lists.length && el instanceof HTMLInputElement) el.value = "";
    if (closes.includes("escape")) hide();
  });
  if (o.search)
    el.addEventListener("input", () => {
      hide();
      if (o.search === "only" && !(el as HTMLInputElement).value) return;
      setTimeout(() => (hide(), show()), delayMs);
    });
  el.addEventListener("blur", () => closes.includes("blur") && hide());
  el.addEventListener("blur", () => {
    if (o.revertsMs === undefined || !fake.value) return;
    setTimeout(() => {
      fake.value = "";
      if (o.button) el.textContent = "Select One";
      else (el as HTMLInputElement).value = "";
    }, o.revertsMs);
  });
  document.addEventListener("mousedown", (e) => {
    const t = e.target as Node;
    if (closes.includes("outside") && box.isConnected && !box.contains(t) && !fake.lists.some((l) => l.contains(t))) hide();
  });
  fakes.push(fake);
  return fake;
}

/** Labels of the open lists left on the page. */
export function openListCount(): number {
  return document.querySelectorAll('[role="option"]').length;
}

export const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
