// Widgets for the gate pages that replay event orders which once made the Fill click another
// field's list, or report a choice the page didn't hold (review C1, C2, C3). Load after
// choices.js: the ten Yes/No questions of each page are its ARIA comboboxes, and every control
// here joins the same window.__state. None of this was recorded: it is assumed, built to give
// each order its chance. The delays are fixed, whatever ?delay says, and never over 4000 ms.
(function () {
  const state = window.__state;
  let uid = 500;

  const h = (tag, attrs = {}, ...kids) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "text") el.textContent = v;
      else if (v !== null && v !== undefined) el.setAttribute(k, v);
    }
    el.append(...kids.filter(Boolean));
    return el;
  };
  const text = (el) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
  const within = (e, ...els) => e.composedPath().some((n) => els.includes(n));
  const onOutside = (inside, fn) => document.addEventListener("mousedown", (e) => !within(e, ...inside().filter(Boolean)) && fn(), true);

  /**
   * Adds a control's row to the form and its entry to window.__state, as choices.js does. `row`:
   * an element already on the page that stands for the control instead of a row of its own.
   */
  function control({ label, yesNo = false, want = null, accept = want === null ? [] : [want], cases = [], clearedBy = null }, read, row = null) {
    const key = `c${Object.keys(state).length + 1}`;
    if (row) row.dataset.fixture = key;
    else document.getElementById("form").append((row = h("div", { class: "row", "data-fixture": key })));
    const entry = { key, label, yesNo, want, accept, cases, clearedBy };
    for (const k of ["value", "shown", "search"]) Object.defineProperty(entry, k, { get: () => read[k](row), enumerable: true });
    state[key] = entry;
    return row;
  }

  /** A body-level list of options; a click on one calls `pick`. Nothing names it unless `id` is given. */
  function listOf(labels, pick, { id = null, cls = "results" } = {}) {
    return h("ul", { role: "listbox", class: cls, id }, ...labels.map((label) => {
      const li = h("li", { role: "option", "aria-selected": "false", text: label });
      li.addEventListener("click", () => pick(label));
      return li;
    }));
  }

  /**
   * A search box whose list sits in the body. Clicking shows the opening list (a page of a longer
   * one); each query is answered after its own time, however late, whatever was closed or typed
   * meanwhile (a reply that reopens the list: as SuccessFactors does, recorded there).
   * `note`: a "No results" note in its box at once, before the answer comes.
   */
  function lateSearch({ opens, opensMs = 0, results, resultsMs, note = false, listId = null, ...def }) {
    const n = uid++;
    let committed = "";
    let list = null;
    let shownNote = null;
    let asked = 0;
    const input = h("input", { id: `search-${n}`, type: "text", role: "combobox", autocomplete: "off", "aria-expanded": "false", "aria-controls": listId });
    const box = h("div", { class: "search-box" }, h("label", { for: input.id, text: def.label }), h("div", {}, input));
    control(def, {
      value: () => committed,
      shown: () => input.value.trim(),
      search: () => (input.value.trim() === committed ? "" : input.value.trim()),
    }).append(box);
    const close = () => {
      list?.remove();
      shownNote?.remove();
      list = shownNote = null;
      input.setAttribute("aria-expanded", "false");
    };
    /** `page`: the first page of a longer list, as the opening list is; results are whole. */
    const show = (labels, page = false) => {
      close();
      list = listOf(labels, (label) => {
        committed = input.value = label;
        close();
      }, { id: listId, cls: page ? "results virtual" : "results" });
      document.body.append(list);
      input.setAttribute("aria-expanded", "true");
    };
    input.addEventListener("click", () => list || setTimeout(() => show(opens, true), opensMs));
    input.addEventListener("input", () => {
      if (!input.value.trim()) return close();
      const k = ++asked;
      if (note) {
        close();
        shownNote = h("div", { class: "no-results", text: "No results" });
        box.append(shownNote);
      }
      setTimeout(() => show(results(k)), resultsMs(k));
    });
    input.addEventListener("keydown", (e) => e.key === "Escape" && close());
    onOutside(() => [box, list], close);
  }

  /**
   * A listbox button (as Workday's: `value` holds the choice's id, "" when blank) whose list comes
   * `ms` after the click and is named by nothing, or by `listId`. `stays`: once something is
   * chosen, the list stays open, whatever is pressed.
   */
  function slowList({ options, ms = 3000, listId = null, stays = false, ...def }) {
    const n = uid++;
    let committed = "";
    let list = null;
    let opening = null;
    const button = h("button", { type: "button", id: `pick-${n}`, "aria-haspopup": "listbox", "aria-controls": listId, value: "", text: "Select One" });
    const box = h("div", { class: "pick-box" }, h("label", { for: button.id, text: def.label }), h("div", {}, button));
    control(def, { value: () => committed, shown: () => text(button).replace(/^Select One$/, ""), search: () => "" }).append(box);
    const render = () => {
      button.textContent = committed || "Select One";
      button.setAttribute("value", committed ? `${n}-${committed}` : "");
    };
    const close = () => {
      if (stays && committed) return;
      list?.remove();
      list = null;
      button.removeAttribute("aria-expanded");
    };
    const show = () => {
      opening = null;
      if (list) return;
      list = listOf(options, (label) => {
        committed = label;
        render();
        close();
      }, { id: listId });
      document.body.append(list);
      button.setAttribute("aria-expanded", "true");
    };
    button.addEventListener("click", () => {
      if (list) return close();
      opening ??= setTimeout(show, ms); // a close meanwhile doesn't stop it
    });
    button.addEventListener("keydown", (e) => e.key === "Escape" && close());
    onOutside(() => [box, list], close);
    render();
  }

  /**
   * A text box followed by its suggestions list, in `into` (a parent it may share with other boxes,
   * as in a flat form). `fixed`: a row the list always holds ("Use my location"), shown on focus.
   * The results of its first query come `resultsMs` later, whatever happened meanwhile.
   */
  function locationBox({ into, fixed = null, results, resultsMs, ...def }) {
    const n = uid++;
    let committed = "";
    let asked = false;
    const input = h("input", { id: `loc-${n}`, type: "text", autocomplete: "off" });
    const ul = h("ul", { class: "suggestions", style: "display: none" });
    into.append(h("label", { for: input.id, text: def.label }), input, ul);
    control(def, { value: () => committed, shown: () => input.value.trim(), search: () => (input.value.trim() === committed ? "" : input.value.trim()) }, input);
    const row = (label, pick) => {
      const li = h("li", { role: "option", text: label });
      li.addEventListener("mousedown", (e) => e.preventDefault());
      li.addEventListener("click", pick);
      return li;
    };
    const only = () => ul.children.length <= (fixed ? 1 : 0);
    const hide = () => (ul.style.display = "none");
    input.addEventListener("focus", () => {
      if (!fixed) return;
      if (only()) ul.replaceChildren(row(fixed, () => {}));
      ul.style.display = "";
    });
    input.addEventListener("blur", () => only() && hide());
    input.addEventListener("input", () => {
      if (asked || !input.value.trim()) return;
      asked = true;
      setTimeout(() => {
        ul.replaceChildren(...results.map((label) => row(label, () => {
          committed = input.value = label;
          hide();
        })));
        ul.style.display = "";
      }, resultsMs);
    });
    input.addEventListener("keydown", (e) => e.key === "Escape" && hide());
    onOutside(() => [input, ul], hide);
  }

  /** A fieldset of radios or checkboxes, Yes and No. Returns its rows, for the page to move or redraw. */
  function group({ type = "radio", options = ["Yes", "No"], ...def }) {
    const n = uid++;
    const fs = h("fieldset", {}, h("legend", { text: def.label }), ...options.map((o, i) =>
      h("div", { class: "option" }, h("input", { type, id: `g${n}-${i}`, name: `g${n}`, value: o }), h("label", { for: `g${n}-${i}`, text: o }))));
    const on = (row) => Array.from(row.querySelectorAll("input:checked"), (i) => i.value).join(", ");
    control(def, { value: on, shown: (row) => Array.from(row.querySelectorAll("input:checked"), (i) => text(row.querySelector(`label[for="${i.id}"]`))).join(", "), search: () => "" }).append(fs);
    return fs;
  }

  /** A copy of an element as the page would draw it again: no attribute anybody else put there. */
  function fresh(el) {
    const copy = el.cloneNode(true);
    for (const node of [copy, ...copy.querySelectorAll("*")]) for (const a of node.getAttributeNames()) if (a.startsWith("data-af")) node.removeAttribute(a);
    return copy;
  }

  /** The same, blank: as a page that draws it again from a state that lost the answer. */
  function blank(el) {
    const copy = fresh(el);
    for (const i of copy.querySelectorAll("input")) i.checked = false;
    for (const i of [copy, ...copy.querySelectorAll("input,select")]) if ("value" in i && i.type !== "radio" && i.type !== "checkbox") i.value = "";
    return copy;
  }

  /**
   * A focusable box with role combobox (not a text box) that opens its list, in the body and named
   * by nothing, `ms` after it gets the focus or a click.
   */
  function opensOnFocus({ options, ms = 300, ...def }) {
    const n = uid++;
    let committed = "";
    let list = null;
    let opening = null;
    const labelId = `focus-${n}-label`;
    const el = h("div", { id: `focus-${n}`, role: "combobox", tabindex: "0", "aria-haspopup": "listbox", "aria-expanded": "false", "aria-labelledby": labelId, text: "Select One" });
    const box = h("div", { class: "focus-box" }, h("span", { id: labelId, text: def.label }), el);
    control(def, { value: () => committed, shown: () => text(el).replace(/^Select One$/, ""), search: () => "" }).append(box);
    const close = () => {
      clearTimeout(opening);
      opening = null;
      list?.remove();
      list = null;
      el.setAttribute("aria-expanded", "false");
    };
    const open = () => {
      if (list || opening) return;
      opening = setTimeout(() => {
        opening = null;
        list = listOf(options, (label) => {
          committed = label;
          el.textContent = label;
          close();
        });
        document.body.append(list);
        el.setAttribute("aria-expanded", "true");
      }, ms);
    };
    el.addEventListener("focus", open);
    el.addEventListener("click", () => (list ? close() : open()));
    el.addEventListener("keydown", (e) => e.key === "Escape" && close());
    onOutside(() => [box, list], close);
    return el;
  }

  /** A native select or a text box without id or name, inside its label. */
  function bare({ tag, options = [], ...def }) {
    const el = tag === "select" ? h("select", {}, h("option", { value: "", text: "Choose" }), ...options.map((o) => h("option", { value: o, text: o }))) : h("input", { type: "text" });
    const label = h("label", {}, `${def.label} `, el);
    const now = (row) => row.querySelector(tag);
    control(def, { value: (row) => now(row).value, shown: (row) => now(row).value, search: () => "" }).append(label);
    return label;
  }

  window.orders = { lateSearch, slowList, locationBox, group, bare, fresh, blank, opensOnFocus };
})();
