// Dropdown families and their labels, on markup copied from the bank portals surveyed on 2026-11-24.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CapturedAnswer } from "../src/core/answers.ts";
import { startCapture } from "../src/core/capture.ts";
import { choose, readOptions, startRun, type ChoiceRun } from "../src/core/choice.ts";
import { extractFields, findElements } from "../src/core/fields.ts";
import { buildMatchRequest } from "../src/core/llmMatcher.ts";
import { fillPage } from "../src/core/pipeline.ts";
import { unchoose } from "../src/core/unchoose.ts";
import { adapterFor, comboLabel, committedValue, displayedValue, findComboboxes, noteChosen, pressKey, staticOptions, typeText } from "../src/core/widgets.ts";
import { mountFake, wait } from "./fakes.ts";
import { sampleProfile, setBody } from "./helpers.ts";

const $ = (sel: string) => document.querySelector<HTMLElement>(sel)!;
const labels = (f: { options?: Array<{ label: string }> }) => f.options?.map((o) => o.label);

const WORKDAY_PHONE_CODE = (pill: string) => `<div data-automation-id="formField-countryPhoneCode"><label for="phoneNumber--countryPhoneCode"><span>Country Phone Code<abbr aria-hidden="true">*</abbr></span></label>
  <div><div data-automation-id="multiSelectContainer" id="9837" data-uxi-widget-type="multiselect" tabindex="-1"><div data-automation-id="multiselectInputContainer"><div data-automation-hiddensearch="false">
  <input enterkeyhint="search" placeholder="Search" aria-required="true" autocomplete="off" tabindex="0" data-uxi-widget-type="selectinput" data-uxi-multiselect-id="9837" id="phoneNumber--countryPhoneCode" value="">
  <div data-automation-id="promptSelectionLabel"></div><div aria-hidden="true" data-automation-id="promptAriaInstruction"></div></div>
  <div tabindex="-1"><ul role="listbox" tabindex="0" data-automation-id="selectedItemList" aria-label="items selected" data-uxi-widget-type="selectinputlist">${pill}</ul></div></div></div></div></div>`;
const PILL = `<li role="presentation" data-automation-id="menuItem"><div aria-posinset="1" aria-setsize="1" id="pill-db8d" tabindex="-1" aria-label="France (+33), press delete to clear value." role="option" data-automation-id="selectedItem"><div data-automation-id="DELETE_charm" role="presentation"></div><p data-automation-id="promptOption" data-automation-label="France (+33)">France (+33)</p></div></li>`;
const WORKDAY_BUTTON = (aria: string, value: string, text: string) => `<button aria-haspopup="listbox" type="button" value="${value}" aria-label="${aria}" name="source" id="source--source" class="css-16gq7od">${text}</button>`;

const SELECT2 = (options: string) => `<div class="fieldSpec"><label for="8705" id="8705-label">Citizenship<span aria-hidden="true"> *</span></label><div class="ui-widget">
  <select name="8705[]" tabindex="-1" class="select2-hidden-accessible" id="8705" multiple data-select2-id="8705" aria-hidden="true">${options}</select>
  <span class="select2 select2-container select2-container--default" dir="ltr" data-select2-id="1"><span class="selection"><span class="select2-selection select2-selection--multiple" role="combobox" aria-labelledby="8705-label" aria-haspopup="true" aria-expanded="false" aria-required="true" tabindex="-1"><ul class="select2-selection__rendered" role="group"><li class="select2-search select2-search--inline" role="none"><input id="8705-search__field" class="select2-search__field" type="search" tabindex="0" autocomplete="off" role="searchbox" aria-autocomplete="list" aria-labelledby="8705-label" placeholder="Select an option"></li></ul></span></span><span class="dropdown-wrapper" aria-hidden="true"></span></span></div></div>`;

const OLEEO_SELECT2 = `<label for="item_78763">Country</label><div><select id="item_78763" name="item_78763" class="form-control select2-hidden-accessible" multiple tabindex="-1" aria-hidden="true"><option value="524014">Australia</option><option value="523763">United Kingdom</option></select><span class="select2 select2-container select2-container--bootstrap-5" dir="ltr"><span class="selection"><span class="select2-selection select2-selection--multiple" role="combobox" aria-haspopup="true" aria-expanded="false" tabindex="-1" aria-label="Country &nbsp; No value currently selected."><ul class="select2-selection__rendered"></ul><span class="select2-search select2-search--inline"><textarea class="select2-search__field" type="search" tabindex="0" role="searchbox" aria-autocomplete="list" aria-label="Search" placeholder="Select Values"></textarea></span></span></span></span></div>`;

const BOOTSTRAP = `<div class="fieldBox select"><label class="required"><span class="fieldLabel">Genere</span></label><span class="field-input">
  <div class="dropdown bootstrap-select field bs3"><select class="selectpicker field required placeholder" data-title="Seleziona" name="field[0][383639][value]" id="field_0"><option class="bs-title-option" value=""></option><option value="">Seleziona</option><option value="1">Maschio</option><option value="2">Femmina</option><option value="3">N/D</option></select><button type="button" tabindex="-1" class="field dropdown-toggle btn-default form-control bs-placeholder" data-toggle="dropdown" role="combobox" aria-owns="bs-select-2" aria-haspopup="listbox" aria-expanded="false" data-id="field_0" title="Seleziona" id="field_0-btn"><div class="filter-option"><div class="filter-option-inner"><div class="filter-option-inner-inner">Seleziona</div></div> </div><span class="bs-caret"></span></button><div class="dropdown-menu" style="display:none"><div class="inner show" role="listbox" id="bs-select-2" tabindex="-1"><ul class="dropdown-menu inner" role="presentation"></ul></div></div></div></span></div>`;

const SF_HIDDEN = `<input id="tor__fCurrency" name="tor__fCurrency" value="" type="hidden">`;
const SF_INPUT = `<table><tr><th><label id="label_tor__fCurrency" for="tor__fCurrency"> Currency<span class="required">*</span></label></th><td><div id="picklist_Currency"><span id="8:" class="sfCascadingPicklist"><div id="17:_selectContainer" class="paginatedPicklistContainer"><input aria-label="Currency" autocomplete="off" type="text" placeholder="No Selection" title="" aria-controls="18:_listSelect" role="combobox" aria-required="true" class="rcmpaginatedselectinput fd-input" aria-expanded="false" id="17:_input"><button aria-label="Currency" tabindex="-1" class="rcmpaginatedselectbutton" type="button" id="17:_selectButton"></button></div></span></div>${SF_HIDDEN}</td></tr></table>`;

describe("one field per widget", () => {
  it("finds the Workday Country Phone Code prompt, whose marker is on the input", () => {
    setBody(WORKDAY_PHONE_CODE(PILL));
    expect(findComboboxes(document).map((e) => e.id)).toEqual(["phoneNumber--countryPhoneCode"]);
    const f = extractFields(document);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ kind: "combobox", label: "Country Phone Code", required: true, currentValue: "France (+33)", completeness: "unknown" });
    expect(f[0].options).toBeUndefined();
    expect(adapterFor($("input")).family).toBe("workday-search");
  });

  it("lists a select2 widget and its hidden select once, with the select's options", () => {
    setBody(SELECT2(`<option value="">Select an option</option><option value="1">France</option><option value="2">Italy</option><option value="3" disabled>Atlantis</option>`));
    const f = extractFields(document);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ kind: "combobox", label: "Citizenship", required: true, multiple: true, completeness: "complete" });
    expect(f[0].options).toEqual([{ value: "1", label: "France" }, { value: "2", label: "Italy" }]);
    expect(adapterFor($("#8705-search__field".replace("#8", "#\\38 "))).family).toBe("native");
  });

  it("a select2 whose select has no options, or only the chosen ones, is unknown", () => {
    setBody(SELECT2(""));
    expect(extractFields(document)).toMatchObject([{ kind: "combobox", label: "Citizenship", completeness: "unknown", currentValue: "" }]);
    setBody(SELECT2(`<option value="1" selected>France</option>`));
    expect(extractFields(document)).toMatchObject([{ completeness: "unknown", currentValue: "France" }]);
  });

  it("lists a select2 with a search textarea once, named after its select", () => {
    setBody(OLEEO_SELECT2);
    const f = extractFields(document);
    expect(f.map((x) => [x.kind, x.label, x.completeness])).toEqual([["combobox", "Country", "complete"]]);
  });

  it("leaves out the search box of an open select2 or bootstrap-select menu", () => {
    setBody(`<span class="select2-container select2-container--open"><span class="select2-dropdown"><span class="select2-search select2-search--dropdown"><input class="select2-search__field" type="text" role="searchbox" aria-autocomplete="list"></span></span></span>
      <div class="dropdown-menu"><div class="bs-searchbox"><input type="text" role="combobox" aria-label="Search" aria-controls="bs-select-9"></div></div>`);
    expect(extractFields(document)).toEqual([]);
  });

  it("lists a bootstrap-select once, with the select's options and the question as its label", () => {
    setBody(BOOTSTRAP);
    const f = extractFields(document);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ kind: "combobox", label: "Genere", currentValue: "", completeness: "complete" });
    expect(labels(f[0])).toEqual(["Maschio", "Femmina", "N/D"]);
    ($("select") as HTMLSelectElement).value = "2";
    expect(committedValue($("button"))).toBe("Femmina");
    expect(displayedValue($("button"))).toBe("Femmina");
  });

  it("keeps the input of a react-select, not its wrapper", () => {
    setBody(`<div class="select__control" role="combobox"><div class="select__value-container"><div class="select__placeholder">Select...</div><input id="i" role="combobox"></div></div>`);
    expect(findComboboxes(document).map((e) => e.id)).toEqual(["i"]);
    expect(adapterFor($("#i")).family).toBe("react-select");
  });

  it.each([
    ["naming the same list", `<div><label for="i">Country</label><span><input id="i" role="combobox" aria-controls="l"></span><button aria-haspopup="listbox" aria-controls="l" aria-label="Show options"></button></div>`],
    ["in the same box", `<div><label for="i">Country</label><div><input id="i" role="combobox"><button aria-haspopup="listbox" tabindex="-1"><span aria-hidden="true">▼</span></button></div></div>`],
    ["in the same box, under the input's own label", `<div><label for="i" id="lab">Country</label><div><input id="i" role="combobox"><button id="t" aria-haspopup="listbox" aria-labelledby="t lab"></button></div></div>`],
  ])("an input and the button that opens its list are one field: %s", (_n, html) => {
    setBody(html);
    expect(extractFields(document).map((f) => f.label)).toEqual(["Country"]);
    expect(adapterFor($("#i")).root($("#i")).contains($("button"))).toBe(true);
  });

  it.each([
    ["labelled by aria-label", `<div><input role="combobox" aria-label="City"><button aria-haspopup="listbox" aria-label="State"></button></div>`],
    ["labelled by aria-labelledby", `<span id="st">State</span><div><input role="combobox" aria-label="City"><button aria-haspopup="listbox" aria-labelledby="st"></button></div>`],
    ["showing a placeholder", `<div><input role="combobox" aria-label="City" aria-controls="l"><button aria-haspopup="listbox" aria-controls="l" aria-label="State">Select One</button></div>`],
    ["elsewhere, naming the same list", `<div><div><p><input role="combobox" aria-label="City" aria-controls="l"></p></div></div><section><div><div><button aria-haspopup="listbox" aria-controls="l" aria-label="State"></button></div></div></section>`],
    ["with its own label, naming the same list", `<div><input role="combobox" aria-label="City" aria-controls="l"><label for="b">State</label><button id="b" aria-haspopup="listbox" aria-controls="l"></button></div>`],
    ["beside another control, naming the same list", `<div><input role="combobox" aria-label="City" aria-controls="l"><input type="checkbox"><button aria-haspopup="listbox" aria-controls="l" aria-label="State"></button></div>`],
  ])("a button that may be a question of its own stays a field: %s", (_n, html) => {
    setBody(html);
    expect(extractFields(document).filter((f) => f.kind === "combobox").map((f) => f.label).sort()).toEqual(["City", "State"]);
  });

  it("a separate listbox button next to a dropdown input stays a field", () => {
    setBody(`<div><label for="i">Country</label><input id="i" role="combobox"><label for="b">Region</label><button id="b" aria-haspopup="listbox">Select One</button></div>
      <div><input id="j" role="combobox" aria-label="City" aria-controls="x"><button aria-haspopup="listbox" aria-label="State" aria-controls="y">Select One</button></div>`);
    expect(extractFields(document).map((f) => f.label).sort()).toEqual(["City", "Country", "Region", "State"]);
  });

  it("knows each family", () => {
    setBody(`${WORKDAY_BUTTON("Prefix Select One Required", "", "Select One")}${SF_INPUT}<div><input id="aria" role="combobox" class="form-control"></div>
      <div><input id="loc" class="location-input"><div class="dropdown-results"></div></div>`);
    const fam = (sel: string) => adapterFor($(sel)).family;
    expect([fam("button[name=source]"), fam("input.rcmpaginatedselectinput"), fam("#aria"), fam("#loc")]).toEqual(["workday-list", "successfactors", "aria", "typeahead"]);
    expect(adapterFor($("button[name=source]"))).toMatchObject({ autoChoose: true, searchable: false });
    expect(adapterFor($("input.rcmpaginatedselectinput"))).toMatchObject({ autoChoose: true, searchable: true });
  });
});

describe("labels", () => {
  it.each([
    ["How Did You Hear About Us? Select One Required", "", "Select One", "How Did You Hear About Us?", true],
    ["Prefix Select One", "", "Select One", "Prefix", false],
    ["Country France Required", "54c5", "France", "Country", true],
    ["Préfixe Sélectionner Obligatoire", "", "Sélectionner", "Préfixe", true],
    ["Anrede Auswählen Erforderlich", "", "Auswählen", "Anrede", true],
    ["Prefijo Seleccionar Obligatorio", "", "Seleccionar", "Prefijo", true],
    ["Titolo Seleziona Obbligatorio", "", "Seleziona", "Titolo", true],
    ["Aanhef Selecteer Vereist", "", "Selecteer", "Aanhef", true],
    ["Prefixo Selecione Obrigatório", "", "Selecione", "Prefixo", true],
    ["Visa Sponsorship Required Select One", "", "Select One", "Visa Sponsorship Required", false],
  ])("%s", (aria, value, text, label, required) => {
    setBody(WORKDAY_BUTTON(aria, value, text));
    expect(extractFields(document)[0]).toMatchObject({ label, required });
  });

  it("keeps a real question that ends with 'Required'", () => {
    setBody(`<label for="x">Visa Sponsorship Required</label><input id="x" role="combobox">`);
    expect(extractFields(document)[0]).toMatchObject({ label: "Visa Sponsorship Required", required: false });
  });

  it("leaves the options and the value out of a label wrapped around a bootstrap-select", () => {
    setBody(`<label for="field_0-btn">Genere ${/<div class="dropdown bootstrap-select[\s\S]*<\/div><\/span>/.exec(BOOTSTRAP)![0].replace("</span></div>", "")}</label>`);
    expect(comboLabel($("button"))).toBe("Genere");
  });

  it("keeps a label whose question ends with the shown value", () => {
    setBody(`<label for="x">Are you based in France</label><button id="x" aria-haspopup="listbox">France</button>`);
    expect(comboLabel($("#x"))).toBe("Are you based in France");
  });

  it("doesn't take a value shown inside the widget for its label", () => {
    setBody(`<div><span>Degree</span><div class="select__control"><div class="select__value-container"><div class="select__single-value">Master</div><input role="combobox"></div></div></div>`);
    expect(comboLabel($("input"))).toBe("Degree");
  });
});

describe("honeypots", () => {
  it("skips text fields hidden from assistive tech and from Tab, and only those", () => {
    setBody(`<label for="honey-pot-1">honeypot</label><input id="honey-pot-1" name="honey-pot" cssclass="input-row--invisible" aria-hidden="true" tabindex="-1">
      <div aria-hidden="true"><input id="nested" tabindex="-1"></div>
      <label for="t">City</label><input id="t" tabindex="-1">
      <label for="h">Town</label><input id="h" aria-hidden="true">`);
    expect(extractFields(document).map((f) => f.label)).toEqual(["City", "Town"]);
  });
});

describe("selected pills and placeholders are never options", () => {
  it("in the list an input names", () => {
    setBody(`<input role="combobox" id="c" aria-controls="l"><ul id="l" role="listbox">${PILL}<li role="option" aria-disabled="true">Select One</li><li role="option">No Selection</li><li role="option">Spain (+34)</li></ul>`);
    expect(staticOptions($("#c"))).toEqual([{ value: "Spain (+34)", label: "Spain (+34)" }]);
    expect(extractFields(document)[0]).toMatchObject({ completeness: "unknown", options: [{ label: "Spain (+34)" }] });
  });

  it("a native option without a value, or saying only 'Select', is a placeholder", () => {
    setBody(BOOTSTRAP.replace('<option value="">Seleziona', '<option value="0">Seleziona'));
    expect(labels(extractFields(document)[0])).not.toContain("Seleziona");
  });
});

describe("committed and displayed values", () => {
  it("text typed into an ARIA input is shown, not chosen", () => {
    setBody(`<label for="c">Country</label><div><input role="combobox" id="c" value="France"></div>`);
    const el = $("#c") as HTMLInputElement;
    expect(displayedValue(el)).toBe("France");
    expect(committedValue(el)).toBe("");
    noteChosen(el, "France");
    expect(committedValue(el)).toBe("France");
    el.value = "Fran";
    expect(committedValue(el)).toBe("");
  });

  it("a react-select's chip is chosen, its typed text isn't", () => {
    setBody(`<div class="select__control"><div class="select__value-container"><div class="select__single-value">Canada</div><input id="i" role="combobox" value="Fr"></div></div>`);
    expect(committedValue($("#i"))).toBe("Canada");
    $(".select__single-value").remove();
    expect(committedValue($("#i"))).toBe("");
    expect(displayedValue($("#i"))).toBe("Fr");
  });

  it("another widget's chip is never this one's value", () => {
    setBody(`<div class="container"><div class="select__control"><div class="select__value-container"><div class="select__single-value">Canada</div><input id="a" role="combobox"></div></div><div><input id="b" role="combobox"></div></div>`);
    expect(displayedValue($("#b"))).toBe("");
    expect(committedValue($("#b"))).toBe("");
  });

  it("Workday: a pill, or a button holding an option id", () => {
    setBody(WORKDAY_PHONE_CODE(PILL) + WORKDAY_BUTTON("Country France Required", "54c5", "France"));
    expect(committedValue($("input"))).toBe("France (+33)");
    expect(committedValue($("button"))).toBe("France");
    $("button").setAttribute("value", "");
    expect(committedValue($("button"))).toBe("");
    expect(displayedValue($("button"))).toBe("France");
  });

  it("placeholders and empty widgets are blank", () => {
    setBody(`${WORKDAY_BUTTON("Prefix Select One", "", "Select One")}<div role="combobox" id="mui" tabindex="0">&#8203;</div><div role="combobox" id="set">English UK</div>`);
    expect([displayedValue($("button")), displayedValue($("#mui")), displayedValue($("#set"))]).toEqual(["", "", "English UK"]);
  });

  it("aria-expanded proves nothing", () => {
    setBody(`<div><input role="combobox" id="c" aria-expanded="true" value="Yes"></div>`);
    expect(committedValue($("#c"))).toBe("");
  });

  it("SuccessFactors: typed text isn't a choice", () => {
    setBody(SF_INPUT);
    const el = $("input.rcmpaginatedselectinput") as HTMLInputElement;
    el.value = "AMD";
    expect(committedValue(el)).toBe("");
    expect(displayedValue(el)).toBe("AMD");
  });
});

describe("answer capture", () => {
  const watch = () => {
    let last = new Map<string, CapturedAnswer>();
    const fields = extractFields(document);
    const stop = startCapture(document, fields, (a) => (last = a), { isUserEvent: () => true });
    return { fields, stop, answers: () => [...last.values()].map((a) => [a.question, a.answer]) };
  };

  it("doesn't learn text typed into a dropdown", () => {
    setBody("");
    const fake = mountFake({ label: "Notice period" });
    const w = watch();
    (fake.el as HTMLInputElement).value = "Yes";
    fake.el.dispatchEvent(new Event("input", { bubbles: true }));
    fake.el.dispatchEvent(new Event("change", { bubbles: true }));
    expect(w.answers()).toEqual([]);
    w.stop();
  });

  it.each([false, "before"] as const)("learns a click on an option (list named: %s)", async (named) => {
    setBody("");
    const fake = mountFake({ label: "Notice period", named, options: ["Yes", "No"] });
    const w = watch();
    fake.openNow();
    (fake.lists[0].children[1] as HTMLElement).click();
    await wait(220);
    expect(w.answers()).toEqual([["Notice period", "No"]]);
    w.stop();
  });

  it("an option clicked belongs to the dropdown that names its list, whatever else the click changed", async () => {
    setBody("");
    const a = mountFake({ label: "Mirror" });
    const b = mountFake({ label: "Chosen", named: "before" });
    const w = watch();
    b.openNow();
    const option = b.lists[0].children[0] as HTMLElement;
    option.addEventListener("click", () => ((a.el as HTMLInputElement).value = "Yes"));
    option.click();
    await wait(220);
    expect(w.answers()).toEqual([["Chosen", "Yes"]]);
    w.stop();
  });

  it("an option clicked in one dropdown doesn't prove the same text typed in another", async () => {
    setBody("");
    const a = mountFake({ label: "Typed" });
    const b = mountFake({ label: "Chosen", named: "before" });
    const w = watch();
    (a.el as HTMLInputElement).value = "Yes";
    b.openNow();
    (b.lists[0].children[0] as HTMLElement).click();
    await wait(220);
    expect(w.answers()).toEqual([["Chosen", "Yes"]]);
    w.stop();
  });
});

describe("what the model is sent", () => {
  const sent = (fields: ReturnType<typeof extractFields>) => {
    const req = buildMatchRequest(fields, sampleProfile(), [], new Date("2026-11-24"));
    return JSON.parse(/<fields>\n([\s\S]*)\n<\/fields>/.exec(req.user)![1]) as Array<{ label: string; options: unknown }>;
  };

  it("lists a dropdown's options only when the list is complete", () => {
    setBody(BOOTSTRAP + `<label for="c">City</label><input role="combobox" id="c" aria-controls="l"><ul id="l" role="listbox"><li role="option">Paris</li></ul><label for="s">Level</label><select id="s"><option value="1">A</option></select>`);
    const fields = extractFields(document);
    expect(sent(fields).map((f) => f.options)).toEqual([["Maschio", "Femmina", "N/D"], "not listed: searchable dropdown", ["A"]]);
    fields[1].completeness = "partial";
    expect(sent(fields)[1].options).toBe("not listed: searchable dropdown");
    fields[1].completeness = "complete";
    expect(sent(fields)[1].options).toEqual(["Paris"]);
  });

  const asked: string[] = [];
  const llm = {
    async matchFields(req: { user: string }) {
      const fields = JSON.parse(/<fields>\n([\s\S]*)\n<\/fields>/.exec(req.user)![1]) as Array<{ id: string; label: string }>;
      asked.splice(0, asked.length, ...fields.map((f) => f.label));
      return { answers: fields.map((f) => ({ fieldId: f.id, value: null, values: null, origin: "inferred" as const, confidence: "high" as const })) };
    },
  };

  it("reads each list once, and doesn't ask about a listbox button whose list isn't complete", async () => {
    setBody("");
    const good = mountFake({ label: "Notice", button: true, named: "open", closes: ["escape", "toggle"], options: ["1 month", "3 months"] });
    mountFake({ label: "Long list", button: true, named: "open", setsize: 900, options: ["A", "B"] });
    const city = mountFake({ label: "City of birth", named: "before", setsize: 900, options: ["A", "B"] });
    await fillPage(document, { profile: sampleProfile(), extras: [], llm });
    expect(asked).toEqual(["Notice", "City of birth"]);
    expect([good.opens, city.opens]).toEqual([1, 1]);
    expect(document.querySelectorAll('[role="option"]')).toHaveLength(0);
  });

  it("leaves a SuccessFactors list without its stored value to the candidate and says so", async () => {
    setBody(SF_INPUT.replace("Currency<", "Country<").replace('aria-label="Currency"', 'aria-label="Country"').replace(SF_HIDDEN, "") + `<label for="n">Nickname</label><input id="n">`);
    const r = await fillPage(document, { profile: sampleProfile(), extras: [], llm });
    expect(asked).toEqual(["Nickname"]);
    expect(r.filled).toEqual([]);
    expect(r.items).toMatchObject([{ label: "Country", status: "needs", reason: "Choose this one yourself: this kind of list isn't supported yet" }]);
    expect(findElements(document, r.items[0].fieldId)[0].id).toBe("17:_input");
  });
});

// Recorded live on two banks' SuccessFactors forms (2026-11-24): a choice is proved by the hidden
// `tor__f…` input beside `#picklist_<field>`, and named by the box's `title`, while it shows it.
describe("SuccessFactors: the stored value is the proof", () => {
  const states = (hiddenHtml = SF_HIDDEN) => {
    setBody(SF_INPUT.replace(SF_HIDDEN, hiddenHtml));
    return { input: $("input.rcmpaginatedselectinput") as HTMLInputElement, hidden: document.querySelector<HTMLInputElement>('input[type="hidden"]') };
  };
  const put = (value: string, title: string, stored: string, hiddenHtml?: string) => {
    const { input, hidden } = states(hiddenHtml);
    input.value = value;
    input.title = title;
    if (hidden) hidden.value = stored;
    return input;
  };

  it.each([
    ["blank", "", "", "", ""],
    ["chosen", "AMD", "AMD", "78977", "AMD"],
    ["No Selection chosen", "No Selection", "No Selection", "", ""],
    ["No Selection over a stale stored value", "No Selection", "No Selection", "78977", ""],
    ["the full label typed", "AMD", "No Selection", "", ""],
    ["typed over a choice", "EU", "AMD", "78977", ""],
    ["a choice erased", "", "AMD", "78977", ""],
  ])("%s: committed %j", (_n, value, title, stored, committed) => {
    expect(committedValue(put(value, title, stored))).toBe(committed);
  });

  it("No Selection is shown as blank", () => {
    expect(displayedValue(put("No Selection", "No Selection", ""))).toBe("");
    expect(displayedValue(put("EU", "AMD", "78977"))).toBe("EU");
  });

  it("without a stored value beside its picklist, nothing is proof and the engine doesn't choose", () => {
    for (const elsewhere of ["", `<div><input name="tor__fCurrency" value="78977" type="hidden"></div>`, `<input name="tor__fCountry" value="78977" type="hidden">`]) {
      const input = put("AMD", "AMD", "", elsewhere);
      if (elsewhere) document.body.append(document.createRange().createContextualFragment(elsewhere));
      expect(committedValue(input)).toBe("");
      expect(adapterFor(input)).toMatchObject({ family: "successfactors", autoChoose: false });
    }
    expect(adapterFor(put("", "", "")).autoChoose).toBe(true);
  });
});

/** The fixture's SuccessFactors widget (recorded states and timings), in jsdom with real timers. */
describe("SuccessFactors, on the recorded widget", () => {
  const LIB = join(import.meta.dirname, "../bench/fixtures/forms/lib/choices.js");
  const T = { listMs: 4000, stableMs: 400, keepMs: 300, settleMs: 600, probeBudgetMs: 45_000 };
  const runs: ChoiceRun[] = [];
  const start = () => {
    const run = startRun(document, T);
    runs.push(run);
    return run;
  };
  let timers: unknown[] = [];
  const many = (n: number, name: string) => Array.from({ length: n }, (_, i) => `${name} ${i + 1}`);
  const lib = () => (window as unknown as { choices: { successFactors(d: object): void; currencies: string[]; countries: string[] } }).choices;
  function mount(...defs: Array<{ label: string; options?: string[] }>): HTMLInputElement[] {
    setBody(`<form id="form"></form>`);
    const spy = vi.spyOn(globalThis, "setInterval");
    new Function(readFileSync(LIB, "utf8"))();
    for (const d of defs) lib().successFactors({ options: lib().currencies, ...d });
    timers = spy.mock.results.map((r) => r.value);
    spy.mockRestore();
    return Array.from(document.querySelectorAll<HTMLInputElement>("input[role=combobox]"));
  }
  const hiddenOf = (el: HTMLElement) => el.closest("[data-fixture]")!.querySelector<HTMLInputElement>('input[type="hidden"]')!;
  const shownOptions = () => Array.from(document.querySelectorAll<HTMLElement>('[role="option"]'));
  afterEach(() => {
    runs.splice(0).forEach((r) => r.end());
    timers.forEach((t) => clearInterval(t as number));
    document.body.innerHTML = "";
  });

  it("reads the options of every page under the list's id, never No Selection; a full last page may not be the end", { timeout: 20_000 }, async () => {
    // "No Selection" takes the first row of the first page.
    const [yesNo, currency, onePage, overOne, twoPages] = mount(
      { label: "Are you willing to relocate?", options: ["Yes", "No"] },
      { label: "Currency" },
      { label: "One full page", options: many(99, "Item") },
      { label: "One row on page two", options: many(100, "Item") },
      { label: "Two full pages", options: many(199, "Item") },
    );
    const run = start();
    const read = async (el: HTMLElement) => {
      const r = await readOptions(run, el);
      return [r.options.length, r.completeness, r.options.some((o) => /no selection/i.test(o.label))];
    };
    expect((await readOptions(run, yesNo)).options.map((o) => o.label)).toEqual(["Yes", "No"]);
    expect(await read(yesNo)).toEqual([2, "complete", false]);
    expect(lib().currencies.length).toBeGreaterThan(100);
    expect(await read(currency)).toEqual([lib().currencies.length, "complete", false]);
    expect(await read(onePage)).toEqual([99, "partial", false]);
    expect(await read(overOne)).toEqual([100, "complete", false]);
    expect(await read(twoPages)).toEqual([199, "partial", false]);
    expect(shownOptions()).toEqual([]);
  });

  it("a Fill chooses in it, proved by the stored value; the model never sees No Selection", { timeout: 20_000 }, async () => {
    const [el] = mount({ label: "Are you willing to relocate?", options: ["Yes", "No"] });
    const sent: unknown[] = [];
    const llm = {
      async matchFields(req: { user: string }) {
        const fields = JSON.parse(/<fields>\n([\s\S]*)\n<\/fields>/.exec(req.user)![1]) as Array<{ id: string; options: unknown }>;
        sent.push(...fields.map((f) => f.options));
        return { answers: fields.map((f) => ({ fieldId: f.id, value: "No", values: null, origin: "cv" as const, confidence: "high" as const })) };
      },
    };
    const r = await fillPage(document, { profile: sampleProfile(), extras: [], llm });
    expect(sent).toEqual([["Yes", "No"]]);
    expect([r.filled.length, r.skipped]).toEqual([1, []]);
    expect([el.value, el.title, hiddenOf(el).value !== "", committedValue(el)]).toEqual(["No", "No", true, "No"]);
    expect(shownOptions()).toEqual([]);
  });

  it("undo puts a filled list back to No Selection through its own list", { timeout: 20_000 }, async () => {
    const [el] = mount({ label: "Currency" });
    expect(await choose(start(), el, ["AMD"])).toMatchObject({ ok: true, label: "AMD" });
    expect(await unchoose(start(), el, "")).toBe(true);
    // Its own blank row chosen, and left as the page shows it: nothing typed after, so no search reopens the list.
    expect([el.value, hiddenOf(el).value, committedValue(el), displayedValue(el)]).toEqual(["No Selection", "", "", ""]);
    expect(shownOptions()).toEqual([]);
    await wait(1600);
    expect([shownOptions().length, el.value, hiddenOf(el).value]).toEqual([0, "No Selection", ""]);
  });

  it("undo still clears real text left in its box: only its blank row's text is kept", { timeout: 20_000 }, async () => {
    const [el] = mount({ label: "Currency" });
    typeText(el, "Zimb");
    pressKey(el, "Escape");
    expect([el.value, hiddenOf(el).value, committedValue(el)]).toEqual(["Zimb", "", ""]);
    expect(await unchoose(start(), el, "")).toBe(true);
    expect([el.value, hiddenOf(el).value, committedValue(el), displayedValue(el)]).toEqual(["", "", "", ""]);
  });

  it("a long list the candidate cleared to No Selection is searched: an option only on a later page is chosen", { timeout: 30_000 }, async () => {
    mount(); // the library first, for its country names
    const [el] = mount({ label: "Country", options: lib().countries });
    // Cleared by hand: its list opened, No Selection clicked.
    adapterFor(el).open(el);
    await wait(700);
    shownOptions().find((o) => o.textContent === "No Selection")!.click();
    await wait(200);
    expect([el.value, hiddenOf(el).value, committedValue(el)]).toEqual(["No Selection", "", ""]);
    expect(lib().countries.indexOf("Zimbabwe")).toBeGreaterThanOrEqual(199); // not on the two pages that load by themselves
    expect(await choose(start(), el, ["Zimbabwe"])).toMatchObject({ ok: true, label: "Zimbabwe" });
    expect([el.value, hiddenOf(el).value !== "", committedValue(el)]).toEqual(["Zimbabwe", true, "Zimbabwe"]);
    expect(shownOptions()).toEqual([]);
  });

  it("a cleared list that doesn't have the option is left as it was found: No Selection, no list", { timeout: 30_000 }, async () => {
    mount(); // the library first, for its country names
    const [el] = mount({ label: "Country", options: lib().countries });
    adapterFor(el).open(el);
    await wait(700);
    shownOptions().find((o) => o.textContent === "No Selection")!.click();
    await wait(200);
    const run = start();
    expect(await choose(run, el, ["Atlantis"])).toMatchObject({ ok: false });
    await wait(1600);
    expect([el.value, hiddenOf(el).value, committedValue(el), shownOptions().length]).toEqual(["No Selection", "", "", 0]);
  });

  it("text typed over a choice that the page takes away while the Fill reads another list: listed to check, never undone", { timeout: 30_000 }, async () => {
    const [salary, yesNo] = mount({ label: "Salary currency" }, { label: "Are you willing to relocate?", options: ["Yes", "No"] });
    expect(await choose(start(), salary, ["AMD"])).toMatchObject({ ok: true });
    typeText(salary, "EU");
    pressKey(salary, "Escape");
    await wait(1500);
    pressKey(salary, "Escape"); // the search reply that came after the first Escape
    expect([salary.value, salary.title, committedValue(salary)]).toEqual(["EU", "AMD", ""]);
    const llm = {
      async matchFields(req: { user: string }) {
        const fields = JSON.parse(/<fields>\n([\s\S]*)\n<\/fields>/.exec(req.user)![1]) as Array<{ id: string; label: string }>;
        return { answers: fields.filter((f) => /relocate/.test(f.label)).map((f) => ({ fieldId: f.id, value: "Yes", values: null, origin: "cv" as const, confidence: "high" as const })) };
      },
    };
    const r = await fillPage(document, { profile: sampleProfile(), extras: [], llm });
    expect(committedValue(yesNo)).toBe("Yes");
    expect([salary.value, committedValue(salary)]).toEqual(["AMD", "AMD"]);
    expect(r.items.find((i) => i.label === "Salary currency")).toMatchObject({ status: "check", undoable: false, reason: 'Changed from "EU" to "AMD" while the page was read, before anything was filled' });
  });

  it("text typed over a choice isn't it; choosing its title again puts the choice back", { timeout: 20_000 }, async () => {
    const [el] = mount({ label: "Currency" });
    expect(await choose(start(), el, ["AMD"])).toMatchObject({ ok: true });
    typeText(el, "EU");
    await wait(1500);
    pressKey(el, "Escape");
    expect([el.value, el.title, hiddenOf(el).value !== "", committedValue(el)]).toEqual(["EU", "AMD", true, ""]);
    expect(await choose(start(), el, [el.title])).toMatchObject({ ok: true, label: "AMD" });
    await wait(1500);
    expect([el.value, el.title, committedValue(el)]).toEqual(["AMD", "AMD", "AMD"]);
    expect(shownOptions()).toEqual([]);
  });
});
