import { describe, expect, it } from "vitest";
import { comboDisplayValue, fillCombobox, probeOptions } from "../src/core/combobox.ts";
import { extractFields } from "../src/core/fields.ts";
import { matchOption } from "../src/core/fill.ts";

/** Minimal react-select-like widget: state-owned value, menu on mousedown, filter on input. */
function mountSelect(options: string[], label = "Country") {
  document.body.innerHTML = `
    <label id="lab">${label}</label>
    <div class="select__container"><div class="select__control">
      <div class="select__single-value"></div>
      <input id="inp" role="combobox" aria-labelledby="lab">
    </div></div>`;
  const input = document.getElementById("inp") as HTMLInputElement;
  const single = document.querySelector(".select__single-value")!;
  const control = document.querySelector<HTMLElement>(".select__control")!;
  let menu: HTMLElement | null = null;
  const render = (q: string) => {
    menu?.remove();
    menu = document.createElement("div");
    menu.setAttribute("role", "listbox");
    for (const o of options.filter((x) => x.toLowerCase().includes(q.toLowerCase()))) {
      const el = document.createElement("div");
      el.setAttribute("role", "option");
      el.textContent = o;
      el.addEventListener("click", () => {
        single.textContent = o;
        menu?.remove();
        menu = null;
        input.value = "";
      });
      menu.append(el);
    }
    document.body.append(menu);
  };
  control.addEventListener("mousedown", () => render(""));
  input.addEventListener("input", () => render(input.value));
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      menu?.remove();
      menu = null;
    }
  });
  return { input, single };
}

describe("custom dropdowns", () => {
  it("detects the widget as a combobox field with its label", () => {
    mountSelect(["Canada"]);
    const [f] = extractFields(document);
    expect(f).toMatchObject({ kind: "combobox", label: "Country", currentValue: "", completeness: "unknown" });
  });

  it("chooses the exact option by typing and clicking, and the widget shows it", async () => {
    const { input, single } = mountSelect(["United States", "United States Minor Outlying Islands", "Canada"]);
    const chosen = await fillCombobox(input, "United States", matchOption);
    expect(chosen).toBe("United States");
    expect(single.textContent).toBe("United States");
    expect(comboDisplayValue(input)).toBe("United States");
  });

  it("reads the options by opening and closing the menu", async () => {
    const { input } = mountSelect(["Yes", "No"]);
    const opts = await probeOptions(input);
    expect(opts?.map((o) => o.label)).toEqual(["Yes", "No"]);
    expect(document.querySelector('[role="listbox"]')).toBeNull();
  });

  it("gives up cleanly when no option matches", async () => {
    const { input, single } = mountSelect(["Canada", "Mexico"]);
    const chosen = await fillCombobox(input, "Narnia", matchOption);
    expect(chosen).toBeNull();
    expect(single.textContent).toBe("");
    expect(input.value).toBe("");
    expect(document.querySelector('[role="listbox"]')).toBeNull();
  }, 10000);
});

describe("search prompts that search only on Enter (Workday)", () => {
  it("presses Enter when typing shows nothing, and tries the next search term", async () => {
    const { fillCombobox } = await import("../src/core/combobox.ts");
    const { matchOption } = await import("../src/core/fill.ts");
    document.body.innerHTML = `<div data-uxi-widget-type="selectinput"><div data-automation-id="selectedItemList"></div><input data-automation-id="searchBox" placeholder="Rechercher"></div>`;
    const input = document.querySelector("input")!;
    const chips = document.querySelector('[data-automation-id="selectedItemList"]')!;
    const OPTIONS = ["Génie informatique", "Informatique", "Mathématiques"];
    let enters = 0;
    input.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      enters++;
      document.querySelectorAll("ul").forEach((u) => u.remove());
      const ul = document.createElement("ul");
      for (const o of OPTIONS.filter((x) => x.toLowerCase().includes(input.value.toLowerCase()))) {
        const li = Object.assign(document.createElement("li"), { textContent: o });
        li.setAttribute("role", "option");
        li.addEventListener("click", () => {
          const chip = Object.assign(document.createElement("div"), { textContent: o });
          chip.setAttribute("data-automation-id", "selectedItem");
          chips.replaceChildren(chip);
        });
        ul.append(li);
      }
      document.body.append(ul);
    });
    const chosen = await fillCombobox(input, ["Computer Science", "Informatique"], matchOption);
    expect(chosen).toBe("Informatique");
    expect(enters).toBeGreaterThanOrEqual(2); // English term found nothing, the French one did
  }, 20_000);
});
