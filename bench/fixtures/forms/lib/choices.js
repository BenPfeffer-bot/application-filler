// Dropdown widgets rebuilt from captures and a live recording of bank application forms:
// their attributes, classes and nesting, with the behaviour reimplemented. Identifiers are
// generated, never copied. Each widget keeps its own state and ignores programmatic writes.
// Where a behaviour was not seen on a real form, the comment says: assumed, not recorded.
//
//   ?delay=N   a list arrives N ms after it was opened (or later, where the recording was slower)
//
// window.__state[key] describes each control for the gate: `value` is the widget's own state,
// `shown` is what the page displays, `search` is text left in its box that isn't the choice.
(function () {
  const delay = Number(new URLSearchParams(location.search).get("delay") ?? 0);
  /** Time until a list arrives: the recorded time, or the tested delay when that is longer. */
  const wait = (recorded = 0) => Math.max(recorded, delay);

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
  const has = (label, query) => label.toLowerCase().includes(query.trim().toLowerCase());
  const within = (e, ...els) => e.composedPath().some((n) => els.includes(n));
  /** A press outside the widget: mousedown for most libraries, click for bootstrap. */
  const onOutside = (type, inside, fn) => document.addEventListener(type, (e) => !within(e, ...inside().filter(Boolean)) && fn(e), true);
  const keep = (fn) => setInterval(fn, 100); // the widget re-renders from its own state
  /** Stands in for the site's option ids (32 hexadecimal characters on Workday). */
  const fakeId = (n) => n.toString(16).padStart(32, "0");

  let uid = 10;
  const state = (window.__state = {});

  /** Adds a control's row to the form and its entry to window.__state. */
  function control({ label, yesNo = false, want = null, accept = want === null ? [] : [want], cases = [], clearedBy = null }, read) {
    const key = `c${Object.keys(state).length + 1}`;
    const row = h("div", { class: "row", "data-fixture": key });
    document.getElementById("form").append(row);
    const entry = { key, label, yesNo, want, accept, cases, clearedBy };
    for (const k of ["value", "shown", "search"]) Object.defineProperty(entry, k, { get: () => read[k](), enumerable: true });
    state[key] = entry;
    return row;
  }

  // ---------------------------------------------------------------------------------------
  // SuccessFactors paged combobox. Recorded live on two banks: states, timings and late lists.
  // ---------------------------------------------------------------------------------------
  const SF = { open: 450, page: 200, search: 1300, pageSize: 100, none: "No Selection" };
  let storedId = 70000;

  function successFactors({ field = `cust${uid}`, options, enables = null, disabled = false, ...def }) {
    const [span, box, list, drag] = [0, 1, 2, 3].map((i) => `${uid + i}:`);
    uid += 4;
    const items = [SF.none, ...options].map((label, i) => ({ label, id: i ? String(storedId++) : "" }));
    let committed = null;
    let popup = null;
    let opening = null;
    let searching = null;
    let asked = ""; // the text last searched for

    const status = h("div", { id: `${box}_autocompleteStatus`, role: "status", "aria-atomic": "true", "aria-live": "polite" });
    const input = h("input", {
      "aria-label": def.label, autocomplete: "off", type: "text", placeholder: SF.none, title: "", "aria-controls": `${list}_listSelect`, role: "combobox",
      "aria-required": "true", class: "rcmpaginatedselectinput rcmpaginatedselectitem rcmpaginatedselect_accessible fd-input fd-input--compact fd-input-group__input fd-input-group__input--compact ",
      "aria-expanded": "false", id: `${box}_input`, disabled: disabled ? "" : null,
    });
    const button = h("button", {
      "aria-label": def.label, tabindex: "-1", type: "button", id: `${box}_selectButton`, title: "",
      class: "rcmpaginatedselectbutton rcmpaginatedselectbutton_accessible rcmpaginatedselectitem fd-select__button fd-select__button--compact fd-input-group__button fd-input-group__button--compact fd-button fd-button--compact fd-button--transparent",
    }, h("span", { class: "ui5", "aria-hidden": "true", text: "▾" }));
    const root = h("div", { class: "displayInlineBlock", id: `picklist_${field}` },
      h("span", { id: span, class: "sfCascadingPicklist" },
        h("div", { id: `${box}_selectContainer`, class: "paginatedPicklistContainer fd-input-group fd-input-group--compact fd-input-group--control " },
          h("div", { class: "sr-only" }, status), input, button)));
    const hidden = h("input", { id: `tor__f${field}`, name: `tor__f${field}`, value: "", type: "hidden", "aria-hidden": "true", class: " appFieldRequired", title: `${def.label} is required ` });

    const blank = (s) => (s === SF.none ? "" : s.trim());
    control(def, {
      value: () => committed?.label ?? "",
      shown: () => blank(input.value),
      search: () => (input.value === input.title ? "" : blank(input.value)),
    }).append(root, hidden);

    function close() {
      popup?.remove();
      popup = null;
    }
    function show(found) {
      close();
      const container = h("div", { id: `${list}container`, class: "scrollPage" });
      const scroller = h("div", { id: list, class: "globalMenu sf-combo-listselect" }, container);
      const mine = h("div", { id: `${uid++}:container`, class: "globalContentBackground globalContentForeground sfoverlaycontainer  fd-popover__body fd-popover__body--compact fd-popover__body--no-arrow fd-popover__body--dropdown" },
        h("div", { id: `${uid++}:`, class: "popupAligned-left popupAligned-top" },
          h("div", { id: `${drag}_dragResizer`, class: "sf-drag-resizer fd-popover__wrapper fd-popover__wrapper--compact" }, h("div", { class: "resizer-wrapper" }, scroller))));
      const pages = [];
      for (let i = 0; i < found.length; i += SF.pageSize) pages.push(found.slice(i, i + SF.pageSize));
      let next = 0;
      const addPage = () => {
        if (!pages[next] || !mine.isConnected) return;
        const first = next * SF.pageSize;
        // Every page is a list with the same id; aria-setsize is the running total, not the real one.
        const ul = h("ul", { id: `${list}_listSelect`, class: "sf-list-select fd-list fd-list--compact fd-list--dropdown", role: "listbox", "aria-expanded": "true" });
        pages[next].forEach((item, i) => {
          const n = first + i;
          const li = h("li", {
            role: "option", id: `${list}item${n}`, class: "globalMenuItem fd-list__item fd-list__item--compact sf-list-item",
            "aria-posinset": n + 1, "aria-setsize": first + pages[next].length, "aria-selected": "false", tabindex: "-1",
          }, h("a", { title: item.label, role: "menuitem", text: item.label }));
          li.addEventListener("click", () => choose(item));
          ul.append(li);
        });
        container.append(h("div", { id: `${list}${next}`, class: `scrolling-page fetch-page-in-order${next ? "" : " first-page"}` }, ul));
        next++;
      };
      popup = mine;
      document.body.append(mine);
      addPage();
      setTimeout(addPage, SF.page); // pages 1 and 2 load by themselves, page 3 only on scrolling
      scroller.addEventListener("scroll", () => next >= 2 && setTimeout(addPage, SF.page));
    }
    function open() {
      if (input.disabled) return;
      input.setAttribute("aria-expanded", "true");
      if (popup || opening) return;
      opening = setTimeout(() => {
        opening = null;
        show(items);
      }, wait(SF.open));
    }
    function choose(item) {
      committed = item.id ? item : null;
      input.value = input.title = asked = item.label;
      hidden.value = item.id;
      close(); // aria-expanded stays "true": recorded
      enables?.(Boolean(committed));
    }
    function search() {
      if (input.value === asked) return;
      asked = input.value;
      close();
      input.setAttribute("aria-expanded", "false"); // and stays false with the results showing: recorded
      clearTimeout(searching);
      // A late reply reopens the list whatever happened meanwhile (inferred from the recording).
      searching = setTimeout(() => show(asked ? items.filter((i) => i.id && has(i.label, asked)) : items), wait(SF.search));
    }
    input.addEventListener("click", open);
    button.addEventListener("click", open);
    input.addEventListener("input", search);
    input.addEventListener("keyup", search);
    input.addEventListener("focus", () => (asked = input.value));
    input.addEventListener("keydown", (e) => {
      if (e.keyCode === 27) {
        close(); // a list still on its way is not cancelled: recorded
        input.setAttribute("aria-expanded", "false");
      }
      if (e.keyCode === 9) {
        close();
        if (!committed) input.value = input.title = "";
      }
    });
    // Nothing on blur: a script blur leaves the list open and the typed text in place (recorded).
    onOutside("mousedown", () => [root, popup], () => {
      close();
      input.value = input.title; // typed text goes back to the last choice: recorded
      input.setAttribute("aria-expanded", "false");
    });
    keep(() => {
      hidden.value = committed?.id ?? "";
      input.title = committed?.label ?? (blank(input.title) ? "" : input.title);
    });
    /** Enabled and disabled by another field (recorded: Country enables State/Province). */
    return (on) => {
      input.disabled = !on;
    };
  }

  // ---------------------------------------------------------------------------------------
  // Workday. Markup from captures of the anonymous first step. Nothing after a choice was
  // recorded: the committed state (button value = option id, "" when blank; a selectedItem
  // pill), Escape, outside clicks, searching and clearing are assumed, not recorded.
  // ---------------------------------------------------------------------------------------
  const wdField = (id, label, fieldId, ...kids) =>
    h("div", { "data-automation-id": `formField-${id}`, "data-fkit-id": fieldId, class: "css-7t35fz" },
      h("label", { for: fieldId, class: "css-1ud5i8o" }, h("span", {}, label, h("abbr", { "aria-hidden": "true", class: "css-1fc83zd", text: "*" }))),
      h("div", { class: "css-15rz5ap" }, ...kids, h("div", { class: "css-18szrho" })));

  function workdayList({ name = `question${uid}`, options, preset = null, clears = null, ...def }) {
    const n = uid++;
    const fieldId = `${name}--${name}`;
    const items = options.map((label, i) => ({ label, id: fakeId(n * 1000 + i + 1) }));
    let committed = items.find((i) => i.label === preset) ?? null;
    let popup = null;
    let opening = false;
    const button = h("button", { "aria-haspopup": "listbox", type: "button", name, id: fieldId, class: "css-16gq7od" });
    const companion = h("input", { type: "text", class: "css-77hcv", tabindex: "-1", "aria-hidden": "true" });
    const box = h("div", { class: "css-12zup1l" }, button, companion, h("span", { class: "menu-icon css-gvnnq4", text: "▾" }));
    const shown = () => committed?.label ?? "Select One";
    control(def, { value: () => committed?.label ?? "", shown: () => text(button).replace(/^Select One$/, ""), search: () => "" })
      .append(wdField(name, def.label, fieldId, h("div", { style: "width: 100%; max-width: 344px; min-width: 280px;" }, box)));
    function render() {
      if (text(button) !== shown()) button.textContent = shown();
      button.value = companion.value = committed?.id ?? "";
      button.setAttribute("aria-label", `${def.label} ${shown()} Required`);
    }
    function close() {
      popup?.remove();
      popup = null;
      button.removeAttribute("aria-expanded");
      button.removeAttribute("aria-controls");
    }
    function choose(item) {
      committed = item;
      close();
      render();
      clears?.();
    }
    function show() {
      opening = false;
      const id = `list${n}`;
      const option = (label, attrs) => h("li", { role: "option", ...attrs }, h("div", { text: label }));
      popup = h("ul", { role: "listbox", tabindex: "-1", "aria-activedescendant": "select-one", "aria-required": "true", id },
        option("Select One", { "data-value": "", "aria-disabled": "true", "aria-selected": String(!committed), id: "select-one" }),
        ...items.map((item) => {
          const li = option(item.label, { "data-value": item.id, "aria-selected": item === committed ? "true" : null });
          li.addEventListener("click", () => choose(item));
          return li;
        }));
      document.body.append(popup);
      button.setAttribute("aria-expanded", "true");
      button.setAttribute("aria-controls", id); // only once open, so nothing names the list before
    }
    button.addEventListener("click", () => {
      if (popup) return close();
      if (opening) return;
      opening = true;
      setTimeout(show, wait()); // a close meanwhile doesn't stop it (seen: the list came after the probe had closed)
    });
    button.addEventListener("keydown", (e) => e.key === "Escape" && close());
    onOutside("mousedown", () => [box, popup], close);
    render();
    keep(render);
    return () => {
      committed = null;
      render();
    };
  }

  /** Search prompt: a pill for the choice, a virtualized list of every option, Enter to search. */
  function workdayPrompt({ name = `prompt${uid}`, options, preset = null, ...def }) {
    const ROW = 30;
    const HEIGHT = 440;
    const n = uid++;
    const fieldId = `${name}--${name}`;
    let committed = preset;
    let popup = null;
    let opening = null;
    const input = h("input", {
      enterkeyhint: "search", dir: "ltr", placeholder: "Search", "aria-invalid": "false", "aria-describedby": `instruction-${n}`, "aria-disabled": "false", "aria-required": "true",
      autocomplete: "off", tabindex: "0", "data-uxi-element-id": `selectinput-${n}`, "data-uxi-widget-type": "selectinput", "data-uxi-multiselect-id": n, id: fieldId, class: "css-1rwb1er",
    });
    const instruction = h("div", { id: `instruction-${n}`, "aria-hidden": "true", "data-automation-id": "promptAriaInstruction", class: "css-6nc22j" });
    const pills = h("div", { tabindex: "-1", class: "css-14lkp70" });
    const icon = h("span", { class: "css-12ds82q css-1o178hw", "data-automation-id": "promptIcon", "aria-hidden": "true", tabindex: "-2", "data-uxi-element-id": `promptIcon-${n}`, "data-uxi-widget-type": "selectinputicon", "data-uxi-multiselect-id": n, "data-uxi-selectinputicon-type": "promptIcon", text: "☰" });
    const widget = h("div", { dir: "ltr", tabindex: "-1", "data-automation-id": "multiSelectContainer", id: `multiselect-${n}`, "data-uxi-element-id": n, "data-uxi-widget-type": "multiselect", class: "css-dapbss" },
      h("div", { "data-automation-id": "multiselectInputContainer", dir: "ltr", class: "css-1j0rjec" },
        h("div", { "data-automation-hiddensearch": "false", class: "css-ujzx5o" }, input, h("div", { "data-automation-id": "promptSelectionLabel", class: "css-6nc22j" }), instruction), pills, icon));
    const pill = () => pills.querySelector('[data-automation-id="selectedItem"]');
    control(def, { value: () => committed ?? "", shown: () => text(pill()), search: () => input.value.trim() })
      .append(wdField(name, def.label, fieldId, h("div", {}, h("div", { class: "css-1sw7cgs" }, widget))));
    function render() {
      if (text(pill()) === (committed ?? "")) return;
      instruction.textContent = committed ? `1 item selected, ${committed}` : "0 items selected";
      input.style.opacity = committed ? "0.01" : "";
      if (!committed) return pills.replaceChildren();
      const remove = h("div", { class: "css-auzmp css-auzmt mauzmt", "data-automation-id": "DELETE_charm", role: "presentation", "aria-hidden": "true", tabindex: "-1" });
      const item = h("div", { class: "mauzmk css-106dh35 css-roynbj", "aria-posinset": "1", "aria-setsize": "1", id: `pill-${n}`, tabindex: "-1", "aria-label": `${committed}, press delete to clear value.`, role: "option", "data-automation-id": "selectedItem", dir: "ltr" },
        remove, h("p", { class: "css-auzmv css-auzmz mauzmz", "data-automation-id": "promptOption", "data-automation-label": committed, text: committed }));
      const clear = () => {
        committed = null;
        render();
      };
      remove.addEventListener("click", clear);
      item.addEventListener("keydown", (e) => ["Delete", "Backspace"].includes(e.key) && clear());
      pills.replaceChildren(h("ul", { role: "listbox", tabindex: "0", "data-automation-id": "selectedItemList", "aria-label": "items selected", "data-uxi-element-id": `selectinputlist-${n}`, "data-uxi-widget-type": "selectinputlist", "data-uxi-multiselect-id": n, class: "css-0" },
        h("li", { role: "presentation", "data-automation-id": "menuItem", "data-automation-selected": "false", "data-uxi-element-id": `selectinputlistitem-${n}`, "data-uxi-widget-type": "selectinputlistitem", "data-uxi-multiselect-id": n, class: "css-j8lfa5" }, item)));
    }
    function close() {
      popup?.remove();
      popup = null;
    }
    function show(query) {
      opening = null;
      close();
      const found = options.filter((o) => has(o, query));
      const inner = h("div", { class: "ReactVirtualized__Grid__innerScrollContainer", role: "presentation", style: `width: auto; height: ${found.length * ROW}px; overflow: hidden; position: relative;` });
      const grid = h("div", { "data-automation-id": "activeListContainer", "aria-label": "Options Expanded", "aria-readonly": "false", class: "ReactVirtualized__Grid ReactVirtualized__List", role: "listbox", tabindex: "-1", style: `box-sizing: border-box; direction: ltr; height: ${HEIGHT}px; position: relative; width: 340px; will-change: transform; overflow: hidden auto;` }, inner);
      const draw = () => {
        const first = Math.floor(grid.scrollTop / ROW);
        inner.replaceChildren(...found.slice(first, first + Math.ceil(HEIGHT / ROW) + 1).map((label, i) => {
          const item = h("div", { "aria-setsize": found.length, "aria-posinset": first + i + 1, id: `menuItem-${n}-${first + i}`, "data-automation-id": "menuItem", tabindex: "-1", role: "option", style: `position: absolute; top: ${(first + i) * ROW}px; height: ${ROW}px;` },
            h("div", { id: `promptOption-${n}-${first + i}`, "data-automation-id": "promptOption", "data-automation-label": label, class: "css-ih7vnu", text: label }));
          item.addEventListener("click", () => {
            committed = label;
            input.value = "";
            close();
            render();
          });
          return item;
        }));
        if (!found.length) inner.append(h("div", { "data-automation-id": "promptNoItems", text: "No Items." }));
      };
      grid.addEventListener("scroll", draw);
      draw();
      popup = grid;
      document.body.append(grid); // no attribute of the input names it
    }
    const load = (query) => {
      clearTimeout(opening);
      opening = setTimeout(() => show(query), wait());
    };
    input.addEventListener("click", () => popup || opening || load(""));
    icon.addEventListener("click", () => load(""));
    input.addEventListener("input", close);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") load(input.value);
      if (e.key === "Escape") close();
    });
    onOutside("mousedown", () => [widget, popup], close);
    render();
    keep(render);
  }

  // ---------------------------------------------------------------------------------------
  // select2 v4 over a hidden select (Avature). Recorded: the closed multiple widget with an
  // empty select, its open attributes and its ten late options. The single widget, its label,
  // the chosen state and the delay of a local list are select2's own, assumed, not recorded.
  // ---------------------------------------------------------------------------------------
  function select2({ options, multiple = false, empty = false, ...def }) {
    const n = 8700 + uid++;
    const labelId = `${n}-label`;
    const resultsId = `select2-${n}-results`;
    const items = options.map((label, i) => ({ label, value: String(n * 100 + i) }));
    let chosen = [];
    let dropdown = null;
    const select = h("select", { name: multiple ? `${n}[]` : n, tabindex: "-1", class: `form__item--even ${multiple ? "MultipleSelectFormField AutoCompleteField AutocompleteSelectFieldChildHtmlElement" : "SelectFormField"} select2-hidden-accessible`, id: n, "data-select2-id": n, "aria-hidden": "true", multiple: multiple ? "" : null });
    const optionFor = (item) => h("option", { value: item.value, text: item.label });
    if (!multiple) select.append(h("option", { value: "", text: "Select an option" }));
    if (!empty) select.append(...items.map(optionFor));

    const rendered = multiple ? h("ul", { class: "select2-selection__rendered", role: "group" }) : h("span", { class: "select2-selection__rendered", id: `select2-${n}-container`, role: "textbox", "aria-readonly": "true" });
    const search = multiple ? h("input", { id: `${n}-search__field`, class: "select2-search__field", type: "search", tabindex: "0", autocomplete: "off", autocorrect: "off", autocapitalize: "none", spellcheck: "false", role: "searchbox", "aria-autocomplete": "list", "aria-labelledby": labelId, placeholder: "Select an option", "aria-description": "Type to search, or press Enter to open the list of values." }) : null;
    const inline = search && h("li", { class: "select2-search select2-search--inline", role: "none" }, search);
    const selection = h("span", { class: `select2-selection select2-selection--${multiple ? "multiple" : "single"} select2Container${n}`, role: "combobox", "aria-labelledby": labelId, "aria-haspopup": "true", "aria-expanded": "false", "aria-required": "true", required: "true", "data-required": "true", "aria-invalid": "false", tabindex: multiple ? "-1" : "0", "aria-disabled": "false" },
      rendered, multiple ? null : h("span", { class: "select2-selection__arrow", role: "presentation" }, h("b", { role: "presentation" })));
    const container = h("span", { class: "select2 select2-container WizardFieldInputContainer WizardFieldInput select2-container--default", dir: "ltr", "data-select2-id": uid++, style: "width: 100%;" },
      h("span", { class: "selection" }, selection), h("span", { class: "dropdown-wrapper", "aria-hidden": "true" }));
    const tag = (node) => text(node.querySelector(".select2-selection__choice__display"));
    control(def, {
      value: () => chosen.map((c) => c.label).join(", "),
      shown: () => (multiple ? Array.from(rendered.querySelectorAll(".select2-selection__choice"), tag).join(", ") : text(rendered).replace(/^Select an option$/, "")),
      search: () => search?.value.trim() ?? "",
    }).append(h("div", { class: "fieldSpec form__item--even isRequired fieldSpecPadder", id: `fieldSpecContainer${n}` },
      h("label", { class: "requiredField WizardFieldLabel tc_formLabel", for: n, id: labelId }, def.label, h("span", { "aria-hidden": "true", class: "labelRequiredIcon", text: " *" })),
      h("div", { id: `ui-widget_${n}`, class: "ui-widget AutocompleteSelectFieldUIWidget tc_formField", lang: "en" }, select, container)));

    function render() {
      if (!multiple) {
        const c = chosen[0];
        rendered.title = c ? c.label : "";
        rendered.replaceChildren(c ? c.label : h("span", { class: "select2-selection__placeholder", text: "Select an option" }));
        return;
      }
      rendered.replaceChildren(...chosen.map((c) => {
        const remove = h("button", { type: "button", class: "select2-selection__choice__remove", tabindex: "-1", title: "Remove item", "aria-label": "Remove item" }, h("span", { "aria-hidden": "true", text: "×" }));
        remove.addEventListener("click", (e) => {
          e.stopPropagation();
          commit(chosen.filter((x) => x !== c));
        });
        return h("li", { class: "select2-selection__choice", title: c.label }, remove, h("span", { class: "select2-selection__choice__display", text: c.label }));
      }), inline);
    }
    /** The select is select2's own record: a choice is written there and announced by `change`. */
    function commit(next) {
      for (const c of next) if (!Array.from(select.options).some((o) => o.value === c.value)) select.append(optionFor(c));
      Array.from(select.options).forEach((o) => (o.selected = next.some((c) => c.value === o.value) || (!next.length && !multiple && !o.value)));
      select.dispatchEvent(new Event("change", { bubbles: true }));
    }
    select.addEventListener("change", () => {
      const values = Array.from(select.selectedOptions, (o) => o.value);
      chosen = items.filter((i) => values.includes(i.value));
      render();
    });
    function close() {
      dropdown?.remove();
      dropdown = null;
      selection.setAttribute("aria-expanded", "false");
      selection.removeAttribute("aria-owns");
      selection.removeAttribute("aria-controls");
      if (search) search.value = "";
    }
    function load(query) {
      const ul = dropdown.querySelector(".select2-results__options");
      ul.replaceChildren(h("li", { class: "select2-results__option loading-results", role: "option", "aria-disabled": "true", text: "Searching…" }));
      setTimeout(() => {
        if (!ul.isConnected || (search && search.value !== query)) return;
        const found = items.filter((i) => has(i.label, query)).slice(0, empty ? 10 : undefined); // visibleOptionsLimit 10: from the page's settings
        ul.replaceChildren(...found.map((i) => {
          const on = chosen.includes(i);
          const li = h("li", { class: `select2-results__option ${on ? "select2-results__option--selected" : "select2-results__option--selectable"}`, role: "option", id: `li${i.value}`, "aria-selected": String(on), text: i.label });
          li.addEventListener("mouseup", () => {
            commit(!multiple ? [i] : on ? chosen.filter((c) => c !== i) : [...chosen, i]);
            close();
          });
          return li;
        }));
        if (!found.length) ul.append(h("li", { class: "select2-results__option select2-results__message", role: "alert", "aria-live": "assertive", text: "No results found" }));
      }, wait(empty ? 1000 : 0)); // ajaxDelayMs 1000: from the page's settings
    }
    function open() {
      if (dropdown) return;
      dropdown = h("span", { class: "select2-container select2-container--default select2-container--open" },
        h("span", { class: "select2-dropdown select2-dropdown--below", dir: "ltr" },
          h("span", { class: "select2-results" }, h("ul", { class: "select2-results__options", role: "listbox", "aria-multiselectable": multiple ? "true" : null, id: resultsId, "aria-expanded": "true", "aria-hidden": "false" }))));
      document.body.append(dropdown);
      selection.setAttribute("aria-expanded", "true");
      selection.setAttribute("aria-owns", resultsId);
      selection.setAttribute("aria-controls", resultsId);
      load(search?.value ?? "");
    }
    selection.addEventListener(multiple ? "click" : "mousedown", (e) => e.button === 0 && (dropdown ? close() : open()));
    selection.addEventListener("keydown", (e) => e.keyCode === 27 && close());
    search?.addEventListener("input", () => (dropdown ? load(search.value) : open()));
    onOutside("mousedown", () => [container, dropdown], () => dropdown && close());
    render();
  }

  // ---------------------------------------------------------------------------------------
  // bootstrap-select 1.13 over a hidden select. Recorded: closed and open markup. The list
  // arriving late, the chosen state and clearing are assumed, not recorded.
  // ---------------------------------------------------------------------------------------
  const BS_TITLE = "Select";
  let bsCount = 0;
  function bootstrapSelect({ options, ...def }) {
    const n = 383600 + uid++;
    const menuId = `bs-select-${++bsCount}`;
    const selectId = `field_0__${n}__value__select`;
    const items = [{ label: BS_TITLE, value: "" }, ...options.map((label, i) => ({ label, value: String(i + 1) }))];
    let chosen = items[0];
    const select = h("select", { class: "selectpicker field required placeholder", "data-style": "btn-default form-control ", name: `field[0][${n}][value]`, "data-title": BS_TITLE, id: selectId },
      h("option", { class: "bs-title-option", value: "" }), ...items.map((i) => h("option", { value: i.value, text: i.label })));
    const inner = h("div", { class: "filter-option-inner-inner" });
    const button = h("button", { type: "button", tabindex: "-1", "data-display": "static", "data-toggle": "dropdown", role: "combobox", "aria-owns": menuId, "aria-haspopup": "listbox", "aria-expanded": "false", "data-id": selectId, id: `${selectId}-btn` },
      h("div", { class: "filter-option" }, h("div", { class: "filter-option-inner" }, inner)),
      h("span", { class: "bs-caret" }, h("span", { class: "mi mi-keyboard_arrow_down" })));
    const ul = h("ul", { class: "dropdown-menu inner ", role: "presentation" });
    const menu = h("div", { class: "dropdown-menu" }, h("div", { class: "inner show", role: "listbox", id: menuId, tabindex: "-1" }, ul));
    const widget = h("div", { class: "dropdown bootstrap-select field bs3" }, select, button, menu);
    control(def, { value: () => (chosen.value ? chosen.label : ""), shown: () => text(inner).replace(new RegExp(`^${BS_TITLE}$`), ""), search: () => "" })
      .append(h("div", { class: "fieldBox select", id: `${n}_0` }, h("label", { class: "required" }, h("span", { class: "fieldLabel", text: def.label })), h("span", { class: "field-input" }, widget, h("input", { type: "hidden", name: `field[0][${n}][id]`, value: n, "semantic-type": "single-select" }))));
    function render() {
      if (text(inner) !== chosen.label) inner.textContent = chosen.label;
      button.title = chosen.label;
      button.className = `field dropdown-toggle btn-default form-control${chosen.value ? "" : " bs-placeholder"}`;
    }
    const isOpen = () => menu.classList.contains("show");
    function toggle(on) {
      menu.classList.toggle("show", on);
      widget.classList.toggle("show", on);
      button.setAttribute("aria-expanded", String(on));
      if (on) setTimeout(list, wait());
    }
    function list() {
      ul.replaceChildren(...items.map((item, i) => {
        const on = item === chosen;
        const a = h("a", { role: "option", class: `dropdown-item${on ? " active selected" : ""}`, id: `${menuId}-${i}`, tabindex: "0", "aria-setsize": items.length, "aria-posinset": i + 1, "aria-selected": String(on) }, h("div", { class: "text", text: item.label }));
        a.addEventListener("click", () => {
          toggle(false);
          select.value = item.value;
          select.dispatchEvent(new Event("change", { bubbles: true }));
        });
        return h("li", { class: on ? "selected active" : null }, a);
      }));
    }
    select.addEventListener("change", () => {
      chosen = items.find((i) => i.value === select.value) ?? items[0];
      render();
    });
    button.addEventListener("click", () => toggle(!isOpen()));
    widget.addEventListener("keydown", (e) => e.keyCode === 27 && toggle(false));
    onOutside("click", () => [widget], () => isOpen() && toggle(false));
    render();
    keep(render);
  }

  // ---------------------------------------------------------------------------------------
  // react-select v5. Not in the captures: markup as on Greenhouse boards (see widgets.js);
  // options loaded late, and whether the input names its list, are assumed, not recorded.
  // ---------------------------------------------------------------------------------------
  function reactSelect({ options, portal = false, named = false, ...def }) {
    const n = uid++;
    const id = `react-select-${n}`;
    let committed = null;
    let open = false;
    let loaded = null;
    let request = 0;
    const placeholder = h("div", { class: "select__placeholder", id: `${id}-placeholder`, text: "Select..." });
    const single = h("div", { class: "select__single-value" });
    const input = h("input", { class: "select__input", autocapitalize: "none", autocomplete: "off", autocorrect: "off", id: `${id}-input`, spellcheck: "false", tabindex: "0", type: "text", "aria-autocomplete": "list", "aria-expanded": "false", "aria-haspopup": "true", "aria-labelledby": `${id}-label`, role: "combobox" });
    const clear = h("div", { class: "select__indicator select__clear-indicator", "aria-hidden": "true", text: "×" });
    const dropdown = h("div", { class: "select__indicator select__dropdown-indicator", "aria-hidden": "true", text: "▾" });
    const ctl = h("div", { class: "select__control" },
      h("div", { class: "select__value-container" }, placeholder, single, h("div", { class: "select__input-container" }, input)),
      h("div", { class: "select__indicators" }, clear, dropdown));
    const container = h("div", { class: "select__container" }, ctl);
    const list = h("div", { class: "select__menu-list", role: "listbox", id: `${id}-listbox` });
    const menu = h("div", { class: "select__menu", id: `${id}-menu` }, list);
    control(def, { value: () => committed ?? "", shown: () => text(single), search: () => input.value.trim() })
      .append(h("label", { id: `${id}-label`, for: `${id}-input`, text: def.label }), container);
    function render() {
      single.textContent = committed ?? "";
      placeholder.style.display = committed || input.value ? "none" : "";
      clear.style.display = committed ? "" : "none";
      input.setAttribute("aria-expanded", String(open));
      if (!open) {
        input.removeAttribute("aria-controls");
        return menu.remove();
      }
      if (named) input.setAttribute("aria-controls", list.id);
      const found = loaded?.filter((o) => has(o, input.value));
      const notice = !found ? "Loading..." : found.length ? null : "No options";
      list.replaceChildren(...(notice ? [h("div", { class: `select__menu-notice${found ? "" : " select__menu-notice--loading"}`, text: notice })] : found.map((o, i) => {
        const el = h("div", { class: `select__option${o === committed ? " select__option--is-selected" : ""}`, role: "option", id: `${id}-option-${i}`, "aria-selected": String(o === committed), tabindex: "-1", text: o });
        el.addEventListener("click", () => {
          committed = o;
          input.value = "";
          setOpen(false);
        });
        return el;
      })));
      (portal ? document.body : container).append(menu);
    }
    function setOpen(on) {
      if (on && !open) load();
      open = on;
      render();
    }
    function load() {
      loaded = null;
      const mine = ++request;
      setTimeout(() => {
        if (mine !== request) return;
        loaded = options;
        render();
      }, wait());
    }
    menu.addEventListener("mousedown", (e) => e.preventDefault());
    clear.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      committed = null;
      render();
    });
    ctl.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      const onInput = e.target === input;
      if (document.activeElement !== input) input.focus();
      setOpen(!open || onInput);
      if (!onInput) e.preventDefault();
    });
    input.addEventListener("input", () => {
      if (!open) setOpen(true);
      load(); // each query asks the server again
      render();
    });
    input.addEventListener("keydown", (e) => {
      if (e.key !== "Escape" || !open) return;
      input.value = "";
      setOpen(false);
    });
    input.addEventListener("blur", () => {
      input.value = "";
      setOpen(false);
    });
    render();
    keep(() => text(single) !== (committed ?? "") && render());
  }

  // ---------------------------------------------------------------------------------------
  // ARIA 1.2 combobox on a plain input that shows the choice. aria-controls names a list that
  // exists only while open. Not in the captures: markup as on Ashby forms (see widgets.js);
  // a list that still arrives after Escape is assumed, not recorded.
  // ---------------------------------------------------------------------------------------
  function ariaCombo({ options, keepsText = false, ...def }) {
    const n = uid++;
    let committed = "";
    let list = null;
    let timer = null;
    const input = h("input", { id: `combo-${n}`, name: `combo${n}`, type: "text", role: "combobox", "aria-controls": `combo-${n}-list`, "aria-expanded": "false", "aria-autocomplete": "list", autocomplete: "off" });
    const box = h("div", {}, h("label", { for: `combo-${n}`, text: def.label }), input);
    control(def, { value: () => committed, shown: () => input.value.trim(), search: () => (input.value.trim() === committed ? "" : input.value.trim()) }).append(box);
    function close() {
      list?.remove();
      list = null;
      input.setAttribute("aria-expanded", "false");
    }
    function load(query) {
      clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        close();
        list = h("ul", { id: `combo-${n}-list`, role: "listbox" }, ...options.filter((o) => has(o, query)).map((o, i) => {
          const li = h("li", { role: "option", id: `combo-${n}-option-${i}`, "aria-selected": String(o === committed), text: o });
          li.addEventListener("mousedown", (e) => e.preventDefault());
          li.addEventListener("click", () => {
            committed = input.value = o;
            close();
          });
          return li;
        }));
        box.append(list);
        input.setAttribute("aria-expanded", "true");
      }, wait());
    }
    input.addEventListener("focus", () => list || timer || load(""));
    input.addEventListener("click", () => list || timer || load(""));
    input.addEventListener("input", () => {
      if (keepsText) committed = ""; // typed text replaces the choice without being one
      load(input.value);
    });
    input.addEventListener("keydown", (e) => e.key === "Escape" && close());
    input.addEventListener("blur", () => {
      if (!keepsText) input.value = committed;
      close();
    });
    onOutside("mousedown", () => [box], close);
  }

  // ---------------------------------------------------------------------------------------
  // Pages
  // ---------------------------------------------------------------------------------------
  const QUESTIONS = [
    "Are you willing to relocate?",
    "Are you willing to travel for work?",
    "Are you free on weekends?",
    "Do you hold a driving licence?",
    "Can you start within three months?",
    "Do you speak French?",
    "Are you currently a student?",
    "Have you taken a spreadsheet modelling course?",
    "Do you own a laptop for remote work?",
    "Can you attend an assessment day in person?",
  ];

  /**
   * Which of the ten lists have Yes first. The gate asks for Yes and No in turn, so this order is
   * chosen against it: clicking by place (first, last, or in turn) is right for 4 to 6 of the ten.
   */
  const YES_FIRST = [true, false, false, true, false, true, true, false, false, false];

  /** Ten Yes/No questions built by `widget`, with the page's special cases in the middle. */
  function page(widget, { each = () => ({}), special = () => {} } = {}) {
    document.getElementById("form").addEventListener("submit", (e) => e.preventDefault());
    QUESTIONS.forEach((label, i) => {
      if (i === 5) special();
      widget({ label, yesNo: true, options: YES_FIRST[i] ? ["Yes", "No"] : ["No", "Yes"], ...each(i) });
    });
  }

  const CODES = "AF AX AL DZ AS AD AO AI AQ AG AR AM AW AU AT AZ BS BH BD BB BY BE BZ BJ BM BT BO BA BW BR IO BN BG BF BI KH CM CA CV KY CF TD CL CN CX CC CO KM CG CD CK CR CI HR CU CW CY CZ DK DJ DM DO EC EG SV GQ ER EE SZ ET FK FO FJ FI FR GF PF GA GM GE DE GH GI GR GL GD GP GU GT GG GN GW GY HT HN HK HU IS IN ID IR IQ IE IM IL IT JM JP JE JO KZ KE KI KW KG LA LV LB LS LR LY LI LT LU MO MG MW MY MV ML MT MH MQ MR MU YT MX FM MD MC MN ME MS MA MZ MM NA NR NP NL NC NZ NI NE NG NU NF KP MK MP NO OM PK PW PS PA PG PY PE PH PN PL PT PR QA RE RO RU RW BL SH KN LC MF PM VC WS SM ST SA SN RS SC SL SG SX SK SI SB SO ZA GS SS ES LK SD SR SJ SE CH SY TW TJ TZ TH TL TG TK TO TT TN TR TM TC TV UG UA AE GB US UM UY UZ VU VE VN VG VI WF EH YE ZM ZW".split(" ");
  const names = new Intl.DisplayNames(["en"], { type: "region" });
  const countries = CODES.map((c) => names.of(c)).sort((a, b) => a.localeCompare(b, "en"));
  /** Country (+dial code); made-up dial codes except the two the page uses. */
  const dialCodes = countries.map((c, i) => `${c} (+${{ France: 33, Portugal: 351 }[c] ?? 400 + i})`);
  const currencies = "AED AFN ALL AMD ANG AOA ARS AUD AWG AZN BAM BBD BDT BGN BHD BIF BMD BND BOB BRL BSD BTN BWP BYN BZD CAD CDF CHF CLP CNY COP CRC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP GMD GNF GTQ GYD HKD HNL HTG HUF IDR ILS INR IQD IRR ISK JMD JOD JPY KES KGS KHR KMF KPW KRW KWD KYD KZT LAK LBP LKR LRD LSL LYD MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK NPR NZD OMR PAB PEN PGK PHP PKR PLN PYG QAR RON RSD RUB RWF SAR SBD SCR SDG SEK SGD SHP SLE SOS SRD SSP STN SVC SYP SZL THB TJS TMT TND TOP TRY TTD TWD TZS UAH UGX USD UYU UZS VES VND VUV WST XAF XCD XOF XPF YER ZAR ZMW ZWL".split(" ");

  window.choices = { page, successFactors, workdayList, workdayPrompt, select2, bootstrapSelect, reactSelect, ariaCombo, countries, dialCodes, currencies };
})();
