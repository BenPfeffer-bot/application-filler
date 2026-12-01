// Renders each synthetic persona's truth.json into a CV file (PDF via Chromium, DOCX via `docx`).
// Run with `npm run make:cvs`. The generated files are committed so the benchmark is stable.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { AlignmentType, Document, HeadingLevel, Packer, Paragraph, TextRun } from "docx";
import type { Truth } from "../truth.ts";

const root = new URL("../fixtures/cvs/", import.meta.url).pathname;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fmt = (d: string | null) => {
  if (!d) return "Present";
  const [y, m] = d.split("-");
  return m ? `${MONTHS[Number(m) - 1]} ${y}` : y;
};
const strip = (u: string) => u.replace(/^https?:\/\/(www\.)?/, "");
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

function twoColumn(t: Truth): string {
  return `<html><head><style>
    body{font-family:Helvetica,Arial,sans-serif;margin:0;color:#222;font-size:10.5pt}
    .wrap{display:flex;min-height:100vh}
    aside{width:32%;background:#1f2a44;color:#eef;padding:28px 20px}
    main{width:68%;padding:28px 26px}
    h1{font-size:22pt;margin:0 0 4px} h2{font-size:11pt;letter-spacing:.08em;text-transform:uppercase;border-bottom:1px solid #ccd;padding-bottom:3px;margin:18px 0 8px}
    aside h2{border-color:#556} .role{margin-bottom:10px} .muted{color:#667} aside .muted{color:#aab}
    p{margin:2px 0 6px}
  </style></head><body><div class="wrap">
  <aside>
    <h2>Contact</h2>
    <p>${t.city}, ${t.regionCode}</p><p>${t.phone}</p><p>${t.email}</p>
    ${t.linkedin ? `<p>${strip(t.linkedin)}</p>` : ""}${t.github ? `<p>${strip(t.github)}</p>` : ""}${t.website ? `<p>${strip(t.website)}</p>` : ""}
    <h2>Skills</h2><p>${t.skills.join(" · ")}</p>
    <h2>Languages</h2>${t.languages.map((l) => `<p>${l.language} <span class="muted">— ${l.level}</span></p>`).join("")}
  </aside>
  <main>
    <h1>${t.fullName}</h1><div class="muted">${t.headline}</div>
    <h2>Profile</h2><p>${esc(t.summary)}</p>
    <h2>Experience</h2>
    ${t.experience.map((e) => `<div class="role"><b>${e.title}</b> — ${e.company}, ${e.location}<div class="muted">${fmt(e.start)} – ${fmt(e.end)}</div><p>${esc(e.description)}</p></div>`).join("")}
    <h2>Education</h2>
    ${t.education.map((e) => `<div class="role"><b>${e.degree}</b>, ${e.school}<div class="muted">${e.start} – ${e.end}${e.gpa ? ` · GPA ${e.gpa}` : ""}</div></div>`).join("")}
  </main></div></body></html>`;
}

function classic(t: Truth): string {
  return `<html><head><style>
    body{font-family:Georgia,serif;margin:40px 52px;color:#111;font-size:11pt}
    h1{font-size:20pt;margin:0;text-align:center} .contact{text-align:center;margin:6px 0 14px;font-size:10pt}
    h2{font-size:12pt;border-bottom:1.5px solid #111;margin:16px 0 6px}
    table{width:100%;border-collapse:collapse} td{vertical-align:top;padding:2px 0} td.d{width:24%;color:#444}
    p{margin:2px 0 8px}
  </style></head><body>
    <h1>${t.fullName}</h1>
    <div class="contact">${t.headline}<br>Anschrift / Address: ${t.postalCode} ${t.city}, ${t.country} · Tel. ${t.phone} · ${t.email}<br>
    ${[t.website, t.linkedin, t.github].filter(Boolean).map((u) => strip(u!)).join(" · ")}</div>
    <h2>Berufserfahrung / Work experience</h2>
    <table>${t.experience.map((e) => `<tr><td class="d">${(e.start ?? "").split("-").reverse().join("/")} – ${e.end ? e.end.split("-").reverse().join("/") : "heute (present)"}</td><td><b>${e.title}</b>, ${e.company} (${e.location})<p>${esc(e.description)}</p></td></tr>`).join("")}</table>
    <h2>Ausbildung / Education</h2>
    <table>${t.education.map((e) => `<tr><td class="d">${e.start} – ${e.end}</td><td><b>${e.degree}</b>, ${e.school}${e.gpa ? ` (Note ${e.gpa})` : ""}</td></tr>`).join("")}</table>
    <h2>Sprachen / Languages</h2><p>${t.languages.map((l) => `${l.language}: ${l.level}`).join(" · ")}</p>
    <h2>Kenntnisse / Skills</h2><p>${t.skills.join(", ")}</p>
  </body></html>`;
}

/** One-page new-grad résumé: education first, then experience, projects and activities. */
function grad(t: Truth): string {
  const e0 = t.education[0];
  return `<html><head><style>
    body{font-family:Calibri,Arial,sans-serif;margin:36px 48px;color:#111;font-size:10.5pt}
    h1{font-size:20pt;margin:0} .contact{margin:2px 0 10px;font-size:9.5pt}
    h2{font-size:10.5pt;text-transform:uppercase;letter-spacing:.06em;border-bottom:1px solid #333;margin:12px 0 4px}
    .row{display:flex;justify-content:space-between} .it{font-style:italic} ul{margin:2px 0 6px 18px;padding:0} p{margin:2px 0 4px}
  </style></head><body>
    <h1>${t.fullName}</h1>
    <div class="contact">${t.city}, ${t.regionCode} · ${t.phone} · ${t.email} · ${[t.linkedin, t.github].filter(Boolean).map((u) => strip(u!)).join(" · ")}</div>
    <h2>Education</h2>
    <div class="row"><b>${e0.school}</b><span>${t.city}, ${t.regionCode}</span></div>
    <div class="row"><span class="it">${e0.degree}; Minor in ${e0.minor}</span><span>Expected ${fmt(e0.end)}</span></div>
    <p>GPA: ${e0.gpa}/${e0.gpaScale} · ${(e0.honors ?? []).join(", ")}</p>
    <p><b>Relevant coursework:</b> ${(e0.coursework ?? []).join(", ")}</p>
    <h2>Experience</h2>
    ${t.experience.map((e) => `<div class="row"><b>${e.title}</b><span>${fmt(e.start)} – ${fmt(e.end)}</span></div><div class="it">${e.company}, ${e.location}</div><ul><li>${esc(e.description)}</li></ul>`).join("")}
    <h2>Projects</h2>
    ${(t.projects ?? []).map((p) => `<div class="row"><span><b>${p.name}</b> | ${p.technologies.join(", ")}</span><span>${fmt(p.start)} – ${fmt(p.end)}</span></div><div class="it">${p.role}${p.url ? ` · ${strip(p.url)}` : ""}</div><ul><li>${esc(p.description)}</li></ul>`).join("")}
    <h2>Leadership &amp; Activities</h2>
    ${(t.activities ?? []).map((a) => `<div class="row"><b>${a.role}, ${a.organization}</b><span>${fmt(a.start)} – ${fmt(a.end)}</span></div><ul><li>${esc(a.description)}</li></ul>`).join("")}
    <h2>Skills</h2><p>${t.skills.join(", ")}</p>
    <h2>Languages</h2><p>${t.languages.map((l) => `${l.language} (${l.level})`).join(", ")}</p>
  </body></html>`;
}

async function docx(t: Truth): Promise<Buffer> {
  const P = (text: string, opts: { bold?: boolean; heading?: (typeof HeadingLevel)[keyof typeof HeadingLevel] } = {}) =>
    new Paragraph({ heading: opts.heading, children: [new TextRun({ text, bold: opts.bold })] });
  const doc = new Document({
    sections: [
      {
        children: [
          new Paragraph({ alignment: AlignmentType.CENTER, heading: HeadingLevel.TITLE, children: [new TextRun(t.fullName)] }),
          new Paragraph({
            alignment: AlignmentType.CENTER,
            children: [new TextRun(`${t.city}, ${t.region}, ${t.postalCode} | ${t.phone} | ${t.email}`)],
          }),
          new Paragraph({
            alignment: AlignmentType.CENTER,
            children: [new TextRun([t.linkedin, t.github, t.website].filter(Boolean).join(" | "))],
          }),
          P("SUMMARY", { heading: HeadingLevel.HEADING_2 }),
          P(t.summary),
          P("EXPERIENCE", { heading: HeadingLevel.HEADING_2 }),
          ...t.experience.flatMap((e) => [
            P(`${e.title} | ${e.company} | ${e.location}`, { bold: true }),
            P(`${fmt(e.start)} - ${fmt(e.end)}`),
            P(e.description),
          ]),
          P("EDUCATION", { heading: HeadingLevel.HEADING_2 }),
          ...t.education.map((e) => P(`${e.degree}, ${e.school} (${e.start} - ${e.end})`)),
          P("CERTIFICATIONS", { heading: HeadingLevel.HEADING_2 }),
          ...t.certifications.map((c) => P(c)),
          P("SKILLS", { heading: HeadingLevel.HEADING_2 }),
          P(t.skills.join(", ")),
          P("LANGUAGES", { heading: HeadingLevel.HEADING_2 }),
          P(t.languages.map((l) => `${l.language} (${l.level})`).join(", ")),
        ],
      },
    ],
  });
  return Packer.toBuffer(doc);
}

const browser = await chromium.launch();
const only = process.argv.slice(2); // e.g. `npm run make:cvs -- noah` to render one persona
for (const id of readdirSync(root)) {
  if (only.length && !only.includes(id)) continue;
  const t = JSON.parse(readFileSync(join(root, id, "truth.json"), "utf8")) as Truth;
  const out = join(root, id, t.file);
  if (t.template === "docx") writeFileSync(out, await docx(t));
  else {
    const page = await browser.newPage();
    await page.setContent(t.template === "two-column" ? twoColumn(t) : t.template === "grad" ? grad(t) : classic(t));
    await page.pdf({ path: out, format: "A4", printBackground: true });
    await page.close();
  }
  console.error(`wrote ${id}/${t.file}`);
}
await browser.close();
