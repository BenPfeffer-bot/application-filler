import { describe, expect, it } from "vitest";
import { extractFields } from "../src/core/fields.ts";
import { fillPage, sameAsCurrent } from "../src/core/pipeline.ts";
import { emptyProfile, migrateProfile, type Profile } from "../src/core/profile.ts";
import { annotateBlocks, expandSections, findSections } from "../src/core/sections.ts";
import { detectWorkdayStep } from "../src/core/workday.ts";

const job = (company: string) => ({ title: "Engineer", company, location: null, startDate: "2020-01", endDate: null, current: false, description: null });
const school = (name: string) => ({ school: name, degree: null, degreeLevel: null, field: null, startDate: null, endDate: null, grade: null });

function profile(jobs: number, schools: number): Profile {
  return migrateProfile({
    ...emptyProfile(),
    experience: Array.from({ length: jobs }, (_, i) => job(`Co ${i + 1}`)),
    education: Array.from({ length: schools }, (_, i) => school(`School ${i + 1}`)),
  });
}

const jobBlock = (i: number) => `
  <div class="job" role="group" aria-labelledby="h${i}">
    <h4 id="h${i}">Work Experience ${i}</h4>
    <button type="button">Delete</button>
    <label for="t${i}">Job Title</label><input id="t${i}" class="title">
    <label for="c${i}">Company</label><input id="c${i}" class="company">
    <div role="group" aria-labelledby="from${i}"><label id="from${i}">From*</label>
      <input aria-label="Month" class="fm"><input aria-label="Year" class="fy"></div>
  </div>`;

/** Workday-like step: work section with one block, education with none; Add appends asynchronously. */
function mount(opts: { inForm?: boolean } = {}) {
  const body = `
    <div data-automation-id="progressBar"><ol>
      <li data-automation-id="progressBarCompletedStep">completed step 1 of 3 My Information</li>
      <li data-automation-id="progressBarActiveStep">current step 2 of 3 My Experience</li>
      <li data-automation-id="progressBarInactiveStep">step 3 of 3 Review</li>
    </ol></div>
    <div id="work"><h3>Work Experience</h3>${jobBlock(1)}<button ${opts.inForm ? "" : 'type="button"'} id="addw">Add Another</button></div>
    <div id="edu"><h3>Education</h3><button type="button" data-automation-id="add-button" id="adde">Add</button></div>
    <button type="button" id="next">Save and Continue</button>`;
  document.body.innerHTML = opts.inForm ? `<form id="f">${body}</form>` : body;
  let jobs = 1;
  let schools = 0;
  const clicks: string[] = [];
  document.getElementById("addw")!.addEventListener("click", () => {
    clicks.push("addw");
    setTimeout(() => document.getElementById("addw")!.insertAdjacentHTML("beforebegin", jobBlock(++jobs)), 20);
  });
  document.getElementById("adde")!.addEventListener("click", () => {
    clicks.push("adde");
    const i = ++schools;
    setTimeout(
      () => document.getElementById("adde")!.insertAdjacentHTML("beforebegin", `<div class="school"><label for="s${i}">School</label><input id="s${i}" class="school-name"></div>`),
      20,
    );
  });
  document.getElementById("next")!.addEventListener("click", () => clicks.push("next"));
  return clicks;
}

describe("repeating sections", () => {
  it("finds experience and education sections by structure", () => {
    mount();
    const s = findSections(document);
    expect(s.map((x) => [x.kind, x.blocks.length, x.label])).toEqual([
      ["experience", 1, "Work Experience"],
      ["education", 0, "Education"],
    ]);
  });

  it("adds a block per profile entry and never presses navigation buttons", async () => {
    const clicks = mount();
    const added = await expandSections(document, profile(3, 2), 1000);
    expect(added).toEqual({ experience: 2, education: 2 });
    expect(document.querySelectorAll(".job")).toHaveLength(3);
    expect(document.querySelectorAll(".school")).toHaveLength(2);
    expect(clicks).not.toContain("next");
  });

  it("cancels the form submission a default-type add button would cause", async () => {
    mount({ inForm: true });
    let submitted = false;
    document.getElementById("f")!.addEventListener("submit", (e) => {
      if (!e.defaultPrevented) submitted = true;
      e.preventDefault(); // jsdom doesn't navigate; record what a browser would have done
    });
    await expandSections(document, profile(2, 0), 1000);
    expect(submitted).toBe(false);
    expect(document.querySelectorAll(".job")).toHaveLength(2);
  });

  it("stops when the button adds nothing", async () => {
    mount();
    document.getElementById("addw")!.replaceWith(Object.assign(document.createElement("button"), { textContent: "Add Another", type: "button" }));
    const added = await expandSections(document, profile(3, 0), 100);
    expect(added.experience).toBe(0);
  });

  it("tags block fields with their profile entry and flags extra blocks", () => {
    mount();
    document.getElementById("addw")!.insertAdjacentHTML("beforebegin", jobBlock(2));
    const fields = extractFields(document);
    const extras = annotateBlocks(document, fields, profile(1, 0));
    const company = fields.filter((f) => f.label === "Company");
    expect(company.map((f) => f.block)).toEqual([
      { kind: "experience", index: 0, extra: false },
      { kind: "experience", index: 1, extra: true },
    ]);
    expect(extras).toEqual([{ kind: "experience", label: "Work Experience 2", index: 1, fieldId: expect.any(String) }]);
  });

  it("looks inside a list wrapper when its children are look-alike blocks", () => {
    document.body.innerHTML = `<section><div><h3>Employment</h3></div><div class="list">${jobBlock(1)}${jobBlock(2)}</div>
      <div><button type="button" aria-label="Add Work Experience">Add Another</button></div></section>`;
    expect(findSections(document).map((s) => [s.kind, s.blocks.length])).toEqual([["experience", 2]]);
  });

  it("labels split date boxes with their group", () => {
    mount();
    expect(extractFields(document).map((f) => f.label)).toContain("From Month");
  });

  it("reads the Workday step from the progress bar", () => {
    mount();
    expect(detectWorkdayStep(document)).toEqual({ name: "My Experience", index: 2, total: 3 });
  });
});

describe("parser corrections", () => {
  it("treats an unchanged answer as no change", () => {
    mount();
    const f = { ...extractFields(document)[0], currentValue: "Curriculum Vitae" };
    expect(sameAsCurrent(f, "curriculum vitae")).toBe(true);
    expect(sameAsCurrent(f, "Lumenfold")).toBe(false);
  });

  it("overwrites wrong pre-filled block values, keeps others, and lists every overwrite", async () => {
    document.body.innerHTML = `
      <div><h3>Work Experience</h3>
        <div class="job"><label for="c1">Company</label><input id="c1" value="Curriculum Vitae">
          <label for="t1">Job Title</label><input id="t1" value="Engineer"></div>
        <button type="button">Add Another</button></div>
      <label for="li">LinkedIn</label><input id="li" value="https://linkedin.com/in/typed">`;
    const p = profile(1, 0);
    const report = await fillPage(document, {
      profile: p,
      extras: [],
      llm: {
        async matchFields(req) {
          const fields = JSON.parse(/<fields>\n([\s\S]*)\n<\/fields>/.exec(req.user)![1]) as Array<{ id: string; label: string; fill_from?: string; current?: string }>;
          expect(fields.every((f) => f.fill_from === "experience[0]")).toBe(true); // LinkedIn isn't sent
          expect(fields.find((f) => f.label === "Company")?.current).toBe("Curriculum Vitae");
          return {
            answers: fields.map((f) => ({ fieldId: f.id, value: f.label === "Company" ? "Co 1" : "Engineer", values: null, origin: "cv" as const, confidence: "high" as const })),
          };
        },
      },
    });
    expect((document.getElementById("c1") as HTMLInputElement).value).toBe("Co 1");
    expect((document.getElementById("li") as HTMLInputElement).value).toBe("https://linkedin.com/in/typed");
    expect(report.filled).toHaveLength(1); // the title already matched: not rewritten
    expect(report.items.find((i) => i.label === "Work Experience: Company")).toMatchObject({ status: "check", reason: 'Replaced "Curriculum Vitae" with what your CV says' });
  });
});

describe("resume upload under a heading", () => {
  it("attaches the CV to a generic upload box in a Resume/CV section only", async () => {
    const { isResumeInput } = await import("../src/core/fill.ts");
    document.body.innerHTML = `<h3>Resume/CV</h3><label for="a">Upload a file (5MB max)</label><input type="file" id="a">
      <h3>Transcripts</h3><label for="b">Upload a file (5MB max)</label><input type="file" id="b">`;
    expect(extractFields(document).map(isResumeInput)).toEqual([true, false]);
  });
});

describe("add buttons in other languages", () => {
  const page = (heading: string, button: string) => `<div><h3>${heading}</h3><div class="b"><label for="x">Titre</label><input id="x"></div><button type="button">${button}</button></div>`;
  it.each([
    ["Expérience professionnelle", "Ajouter", "experience"],
    ["Expérience professionnelle", "Ajouter un autre", "experience"],
    ["Formation", "Ajouter une autre formation", "education"],
    ["Berufserfahrung", "Weitere hinzufügen", "experience"],
    ["Ausbildung", "Hinzufügen", "education"],
    ["Experiencia laboral", "Añadir otro", "experience"],
    ["Educación", "Agregar", "education"],
    ["Esperienza lavorativa", "Aggiungi", "experience"],
  ])("%s / %s", (heading, button, kind) => {
    document.body.innerHTML = page(heading, button);
    expect(findSections(document).map((s) => s.kind)).toEqual([kind]);
  });

  it.each(["Supprimer", "Enregistrer et continuer", "Ajouter un fichier", "Datei hinzufügen", "Envoyer", "Weiter"])("never clicks %s", (button) => {
    document.body.innerHTML = page("Formation", button);
    expect(findSections(document)).toEqual([]);
  });

  it("reads the step name from a French progress bar", () => {
    document.body.innerHTML = `<div data-automation-id="progressBar"><ol>
      <li data-automation-id="progressBarCompletedStep"><span>étape terminée 1 sur 4</span><label>Mes informations</label></li>
      <li data-automation-id="progressBarActiveStep">étape actuelle 2 sur 4 Mon expérience</li></ol></div>`;
    expect(detectWorkdayStep(document)).toEqual({ name: "Mon expérience", index: 2, total: 2 });
  });
});
