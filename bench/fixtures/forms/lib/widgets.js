// Vanilla clones of custom dropdown widgets used by real application systems. Like the
// originals, they keep their own state and ignore programmatic value writes: only real
// interaction (mouse/keyboard events, typing that fires `input`) changes the selection.
(function () {
  const h = (tag, attrs = {}, ...kids) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "class") el.className = v;
      else if (k === "text") el.textContent = v;
      else el.setAttribute(k, v);
    }
    kids.forEach((k) => el.append(k));
    return el;
  };
  const norm = (s) => s.toLowerCase().trim();
  let uid = 0;

  /** react-select (Greenhouse, Lever, many React apps). Opens on mousedown, filters while typing. */
  window.reactSelect = function (mount, { label, name, options, portal = false }) {
    const n = ++uid;
    const lab = h("label", { id: `rs-label-${n}`, for: `rs-input-${n}`, text: label });
    const placeholder = h("div", { class: "select__placeholder", text: "Select..." });
    const single = h("div", { class: "select__single-value" });
    const input = h("input", {
      id: `rs-input-${n}`, class: "select__input", role: "combobox", "aria-expanded": "false",
      "aria-autocomplete": "list", "aria-labelledby": `rs-label-${n}`, autocomplete: "off", type: "text",
    });
    const control = h("div", { class: "select__control" }, h("div", { class: "select__value-container" }, placeholder, single, input), h("div", { class: "select__indicators", text: "▾" }));
    const hidden = h("input", { type: "hidden", name });
    const container = h("div", { class: "select__container" }, control, hidden);
    const menu = h("div", { class: "select__menu", role: "listbox", id: `rs-menu-${n}` });
    mount.append(lab, container);
    const state = { value: "", open: false, query: "", active: 0 };
    const visible = () => options.filter((o) => norm(o).includes(norm(state.query)));
    function render() {
      single.textContent = state.value;
      placeholder.style.display = state.value || state.query ? "none" : "";
      hidden.value = state.value;
      input.setAttribute("aria-expanded", String(state.open));
      menu.replaceChildren();
      if (!state.open) return menu.remove();
      visible().forEach((o, i) => {
        const opt = h("div", { class: `select__option${i === state.active ? " select__option--is-focused" : ""}`, role: "option", id: `rs-opt-${n}-${i}`, text: o });
        opt.addEventListener("mousedown", (e) => e.preventDefault());
        opt.addEventListener("click", () => choose(o));
        menu.append(opt);
      });
      if (!visible().length) menu.append(h("div", { class: "select__menu-notice", text: "No options" }));
      (portal ? document.body : container).append(menu);
    }
    function choose(o) {
      Object.assign(state, { value: o, open: false, query: "" });
      input.value = "";
      render();
    }
    control.addEventListener("mousedown", (e) => {
      if (e.target !== input) e.preventDefault();
      input.focus();
      state.open = !state.open;
      render();
    });
    input.addEventListener("input", () => {
      Object.assign(state, { query: input.value, open: true, active: 0 });
      render();
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") { state.open ? (state.active = Math.min(state.active + 1, visible().length - 1)) : (state.open = true); render(); e.preventDefault(); }
      if (e.key === "Enter" && state.open && visible()[state.active]) { choose(visible()[state.active]); e.preventDefault(); }
      if (e.key === "Escape") { Object.assign(state, { open: false, query: "" }); input.value = ""; render(); }
    });
    input.addEventListener("blur", () => { Object.assign(state, { open: false, query: "" }); input.value = ""; render(); });
    setInterval(() => { if (hidden.value !== state.value) hidden.value = state.value; }, 100); // React re-render wins
    render();
  };

  /** Workday search prompt: type to search, results load asynchronously into a body-level popup. */
  // enterOnly: like real Workday, typing alone doesn't search; Enter does (and the list icon
  // opens the whole list). placeholder: the tenant language's "Search".
  window.workdayPrompt = function (mount, { label, id, options, enterOnly = false, placeholder = "Search" }) {
    const n = ++uid;
    const lab = h("label", { id: `wd-label-${n}`, text: label });
    const input = h("input", { type: "text", "data-automation-id": "searchBox", placeholder, "aria-labelledby": `wd-label-${n}`, autocomplete: "off" });
    const selected = h("div", { "data-automation-id": "selectedItemList" });
    const icon = h("span", { "data-automation-id": "promptIcon", role: "img", "aria-hidden": "true", text: "☰" });
    const widget = h("div", { "data-uxi-widget-type": "selectinput", "data-automation-id": "multiselectInputContainer" }, selected, input, icon);
    icon.addEventListener("click", () => search(""));
    mount.append(h("div", { "data-automation-id": `formField-${id}` }, lab, widget));
    let popup = null, timer = null, value = "";
    const close = () => { popup?.remove(); popup = null; };
    function search(q) {
      clearTimeout(timer);
      timer = setTimeout(() => {
        close();
        popup = h("ul", { role: "listbox", "data-automation-id": "activeListContainer" });
        const hits = options.filter((o) => norm(o).includes(norm(q)));
        hits.forEach((o) => {
          const li = h("li", { role: "option", "data-automation-id": "promptOption", text: o });
          li.addEventListener("click", () => {
            value = o;
            selected.replaceChildren(h("div", { "data-automation-id": "selectedItem", text: o }));
            input.value = "";
            close();
          });
          popup.append(li);
        });
        if (!hits.length) popup.append(h("li", { "data-automation-id": "promptNoItems", text: "No Items." }));
        document.body.append(popup);
      }, 250); // simulated network round trip
    }
    input.addEventListener("input", () => { if (!enterOnly) search(input.value); else close(); });
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") { search(input.value); e.preventDefault(); } if (e.key === "Escape") close(); });
    input.addEventListener("click", () => { if (!popup && !enterOnly) search(""); });
    setInterval(() => { // re-render: selection is owned by the widget, not by DOM edits
      const shown = selected.textContent;
      if (shown !== value) selected.replaceChildren(...(value ? [h("div", { "data-automation-id": "selectedItem", text: value })] : []));
    }, 100);
  };

  /** Workday-style listbox button (e.g. State): a button that opens a list of options. */
  window.listboxButton = function (mount, { label, id, options }) {
    const n = ++uid;
    const lab = h("label", { id: `lb-label-${n}`, text: label });
    const btn = h("button", { type: "button", "aria-haspopup": "listbox", "aria-expanded": "false", "aria-labelledby": `lb-label-${n} lb-btn-${n}`, id: `lb-btn-${n}`, "data-automation-id": id, text: "Select One" });
    mount.append(h("div", {}, lab, btn));
    let list = null, value = "";
    const close = () => { list?.remove(); list = null; btn.setAttribute("aria-expanded", "false"); };
    btn.addEventListener("click", () => {
      if (list) return close();
      list = h("ul", { role: "listbox", id: `lb-list-${n}` });
      options.forEach((o) => {
        const li = h("li", { role: "option", "aria-selected": String(o === value), text: o });
        li.addEventListener("click", () => { value = o; btn.textContent = o; close(); });
        list.append(li);
      });
      btn.setAttribute("aria-expanded", "true");
      btn.setAttribute("aria-controls", list.id);
      document.body.append(list);
    });
    setInterval(() => { const want = value || "Select One"; if (btn.textContent !== want) btn.textContent = want; }, 100);
  };

  /** ARIA 1.2 autocomplete combobox (Ashby, Headless UI, Downshift): the input shows the choice. */
  window.ariaCombo = function (mount, { label, name, options }) {
    const n = ++uid;
    const lab = h("label", { for: `ac-${n}`, text: label });
    const input = h("input", { id: `ac-${n}`, name, role: "combobox", "aria-controls": `ac-list-${n}`, "aria-expanded": "false", "aria-autocomplete": "list", autocomplete: "off" });
    const list = h("ul", { id: `ac-list-${n}`, role: "listbox", hidden: "" });
    mount.append(h("div", {}, lab, input, list));
    let value = "";
    function open(q) {
      list.replaceChildren();
      options.filter((o) => norm(o).includes(norm(q))).forEach((o) => {
        const li = h("li", { role: "option", text: o });
        li.addEventListener("mousedown", (e) => e.preventDefault());
        li.addEventListener("click", () => { value = o; input.value = o; close(); });
        list.append(li);
      });
      list.hidden = false;
      input.setAttribute("aria-expanded", "true");
    }
    const close = () => { list.hidden = true; input.setAttribute("aria-expanded", "false"); };
    input.addEventListener("focus", () => open(""));
    input.addEventListener("input", () => open(input.value));
    // Free text is not a choice: on blur the input reverts to the last chosen option.
    input.addEventListener("blur", () => { input.value = value; close(); });
  };
})();
