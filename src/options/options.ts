import { CONSENT_TEXT, type ClaudeUse } from "../core/consent.ts";
import type { CvFile } from "../core/fill.ts";
import { confirmAnswer, neverEntry, type Answer, type NeverEntry, type RememberMode } from "../core/answers.ts";
import { migrateProfile, ProfileSchema, type Extra, type Profile } from "../core/profile.ts";
import { DEFAULT_COUNTING, skillYearsTable, type SkillCounting, type SkillOverride } from "../core/skills.ts";
import { send } from "../messages.ts";
import type { ActivityEntry } from "../core/activity.ts";
import { EMPTY_VAULT, type Vault } from "../core/vault.ts";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function flash(id: string, text: string, kind: "" | "ok" | "err" = "") {
  const el = $(id);
  el.textContent = text;
  el.classList.toggle("ok", kind === "ok");
  el.classList.toggle("err", kind === "err");
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const make = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

/** A row of the "Your answers" list; `original` is the answer as stored, undefined for a new one. */
interface AnswerRow {
  row: HTMLElement;
  original?: Answer;
  /** What the inputs showed for `original`: an input drops line breaks, so it can differ from the stored text. */
  shown: RowText;
  /** The row now stands for `original` as its inputs showed it (`shown`): updates its source and its note. */
  show(original: Answer | undefined, shown: RowText): void;
}
interface RowText {
  question: string;
  answer: string;
}
let answerRows: AnswerRow[] = [];
let neverRemember: NeverEntry[] = [];

function sourceText(a?: Answer): string {
  if (!a || a.source === "saved") return "Saved by you";
  const when = new Date(a.lastUsed).toLocaleDateString();
  return `Learned${a.host ? ` on ${a.host}` : ""}, ${when}`;
}

/** Why an answer is not used until it is confirmed. */
function confirmText(a: Answer): string {
  const why = a.count > 1 ? "it may have been replaced by one you gave on a form" : "it doesn't say which country it's about";
  return `Check this answer: ${why}. Not used until you confirm it.`;
}

function answerRow(e: Extra, original?: Answer): HTMLElement {
  const row = document.createElement("div");
  row.className = "answer";
  const q = Object.assign(document.createElement("input"), { value: e.label, placeholder: "Question" });
  q.className = "answer-q";
  q.setAttribute("aria-label", "Question");
  const v = Object.assign(document.createElement("input"), { value: e.value, placeholder: "Your answer" });
  v.className = "answer-v";
  v.setAttribute("aria-label", `Answer to ${e.label || "question"}`);
  const src = Object.assign(document.createElement("span"), { className: "muted small source" });
  const note = make("p", "confirm-note small");
  const del = Object.assign(document.createElement("button"), { textContent: "Remove", type: "button" });
  del.addEventListener("click", () => {
    row.remove();
    answerRows = answerRows.filter((r) => r.row !== row);
  });
  del.className = "quiet";
  const acts = make("div", "acts");
  acts.append(del);
  const confirm = Object.assign(document.createElement("button"), { textContent: "Confirm", type: "button" });
  confirm.setAttribute("aria-label", `Confirm your answer to ${e.label}`);
  const never = Object.assign(document.createElement("button"), { textContent: "Never remember", type: "button", className: "quiet" });
  never.title = "Remove this answer and don't learn this question again";
  acts.prepend(confirm, never);
  row.append(q, v, src, acts, note);

  const entry: AnswerRow = {
    row,
    shown: { question: "", answer: "" },
    show(a, shown) {
      entry.original = a;
      entry.shown = shown;
      src.textContent = sourceText(a);
      note.textContent = a?.needsConfirm ? confirmText(a) : "";
      note.hidden = confirm.hidden = !a?.needsConfirm;
      never.hidden = a?.source !== "learned";
    },
  };
  confirm.addEventListener("click", async () => {
    try {
      const problem = await confirmRow(entry);
      flash("answersStatus", problem || "Saved.", problem ? "err" : "ok");
    } catch (err) {
      flash("answersStatus", `Not saved: ${errText(err)}`, "err");
    }
  });
  never.addEventListener("click", async () => {
    const added = neverEntry(entry.original!);
    const list = [...neverRemember.filter((n) => n.key !== added.key), added];
    try {
      await saveRows(answerRows.filter((r) => r !== entry), list);
    } catch (err) {
      return flash("answersStatus", `Not saved: ${errText(err)}`, "err");
    }
    row.remove();
    answerRows = answerRows.filter((r) => r !== entry);
    neverRemember = list;
    showNever();
    flash("answersStatus", "Saved. That question won't be remembered again.", "ok");
  });
  entry.show(original, rowText(entry));
  answerRows.push(entry);
  return row;
}

const inputOf = (r: AnswerRow, cls: "answer-q" | "answer-v") => r.row.querySelector(`.${cls}`) as HTMLInputElement;

function rowText(r: AnswerRow): RowText {
  return { question: inputOf(r, "answer-q").value.trim(), answer: inputOf(r, "answer-v").value.trim() };
}

const sameText = (a: RowText, b: RowText) => a.question === b.question && a.answer === b.answer;

/**
 * The answer a row holds, or null when its question or answer is blank. A row the candidate didn't touch holds exactly
 * what is stored, whatever that is; an answer they edit here becomes theirs.
 */
function readRow(r: AnswerRow): Answer | null {
  const text = rowText(r);
  if (r.original && sameText(text, r.shown)) return r.original;
  if (!text.question || !text.answer) return null;
  return editedAnswer(r.original, text);
}

function editedAnswer(stored: Answer | undefined, text: RowText): Answer {
  const now = Date.now();
  const base: Answer = stored ?? { ...text, key: "", source: "saved", lastUsed: now, count: 1 };
  return { ...confirmAnswer(base, text), lastUsed: now };
}

/** Saves these rows as the list of answers; each then stands for what was saved. */
async function saveRows(rows: AnswerRow[], never?: NeverEntry[]): Promise<void> {
  const read = rows.flatMap((r) => {
    const a = readRow(r);
    return a ? [{ r, a, text: rowText(r) }] : [];
  });
  await send({ type: "af:saveSettings", answers: read.map((x) => x.a), neverRemember: never });
  for (const { r, a, text } of read) r.show(a, text);
}

/**
 * Confirms one row's answer in the list as it is stored now; other rows and stored answers stay as they are.
 * Returns why it was not confirmed, or "".
 */
async function confirmRow(r: AnswerRow): Promise<string> {
  const original = r.original!;
  const text = rowText(r);
  if (!text.question || !text.answer) return "Fill in both the question and the answer first.";
  const { answers } = await send<{ answers: Answer[] }>({ type: "af:getState" });
  // This row's answer as stored now: the same, or given again on a form (learned), or confirmed in another tab (same text).
  const sameKey = (f: (a: Answer) => boolean) => answers.findIndex((a) => a.key === original.key && f(a));
  const at = [
    sameKey((a) => a.source === original.source && sameText(a, original)),
    sameKey((a) => a.source === "learned" && original.source === "learned"),
    sameKey((a) => sameText(a, original)),
  ].find((i) => i >= 0);
  if (at === undefined) return "Not confirmed: this answer was removed since you opened Settings.";
  const stored = answers[at];
  const edited = !sameText(text, r.shown);
  if (!edited && !sameText(stored, original)) {
    inputOf(r, "answer-q").value = stored.question;
    inputOf(r, "answer-v").value = stored.answer;
    r.show(stored, rowText(r));
    return "Not confirmed: this answer changed since you opened Settings. Check the new one.";
  }
  if (!edited && !stored.needsConfirm) {
    r.show(stored, text); // confirmed in another tab
    return "";
  }
  const next = edited ? editedAnswer(stored, text) : confirmAnswer(stored);
  await send({ type: "af:saveSettings", answers: answers.map((a, i) => (i === at ? next : a)) });
  r.show(next, text);
  return "";
}

function showNever() {
  const box = $("never");
  box.replaceChildren();
  $("neverBox").hidden = neverRemember.length === 0;
  for (const entry of neverRemember) {
    const row = document.createElement("div");
    row.className = "row";
    const allow = Object.assign(document.createElement("button"), { textContent: "Allow again", type: "button", className: "quiet" });
    allow.addEventListener("click", async () => {
      neverRemember = neverRemember.filter((n) => n.key !== entry.key);
      await send({ type: "af:saveSettings", neverRemember });
      showNever();
    });
    row.append(Object.assign(document.createElement("span"), { textContent: entry.question, className: "muted" }), allow);
    box.append(row);
  }
}

let currentProfile: Profile | null = null;
let setup = { ready: false, cv: false, profile: false };
let counting: SkillCounting = DEFAULT_COUNTING;
let overrides: SkillOverride[] = [];
let extraSkills: string[] = [];

/** Rows: every skill on the CV (and any you added), the computed years, and your override. */
function showSkills() {
  const body = $("skillsTable").querySelector("tbody")!;
  body.replaceChildren();
  if (!currentProfile) return;
  const table = skillYearsTable(currentProfile, extraSkills, new Date(), counting, []);
  for (const o of overrides) if (!(o.skill in table)) Object.assign(table, skillYearsTable(currentProfile, [o.skill], new Date(), counting, []));
  for (const [skill, ev] of Object.entries(table)) {
    const tr = document.createElement("tr");
    tr.dataset.skill = skill;
    const mine = overrides.find((o) => o.skill.toLowerCase() === skill.toLowerCase());
    const input = Object.assign(document.createElement("input"), { type: "number", min: "0", step: "1", placeholder: String(ev.years), value: mine ? String(mine.years) : "" });
    input.setAttribute("aria-label", `Your years of ${skill}`);
    const why = [...ev.roles, ...ev.projects.map((p) => `Project: ${p}${counting.projects ? "" : " (not counted)"}`)].join("; ") || "No role on your CV names it";
    const years = make("span");
    years.append(make("b", undefined, String(ev.years)), document.createTextNode(`${ev.years === 1 ? "year" : "years"} · ${ev.months} months`));
    if (ev.years === 0) tr.className = "zero";
    const cells = [skill, years, input, why].map((c, i) => {
      const td = document.createElement("td");
      if (typeof c === "string") td.textContent = c;
      else td.append(c);
      if (i === 1) td.className = "years";
      if (i === 3) td.className = "why";
      return td;
    });
    tr.append(...cells);
    body.append(tr);
  }
}

function readOverrides(): SkillOverride[] {
  return Array.from($("skillsTable").querySelectorAll<HTMLTableRowElement>("tbody tr")).flatMap((tr) => {
    const v = tr.querySelector("input")!.value.trim();
    return v === "" ? [] : [{ skill: tr.dataset.skill!, years: Math.max(0, Math.floor(Number(v))) }];
  });
}

const span = (start: string | null, end: string | null, current: boolean) => `${start ?? "?"} to ${current ? "now" : (end ?? "?")}`;

/** A readable summary of the profile; empty values that forms often ask for are highlighted. */
function showProfileView(p: Profile | null) {
  const view = $("profileView");
  view.replaceChildren();
  if (!p) {
    view.append(make("p", "empty", "Your profile appears here after Claude reads your CV."));
    return;
  }
  const who = make("div", "who");
  who.append(make("h3", undefined, p.fullName || [p.firstName, p.lastName].filter(Boolean).join(" ") || "Name missing"));
  if (p.headline) who.append(make("p", "headline", p.headline));
  const dl = make("dl");
  const loc = [p.location?.city, p.location?.region, p.location?.country].filter(Boolean).join(", ");
  const rows: Array<[string, string | null | undefined]> = [
    ["Email", p.email],
    ["Phone", p.phone],
    ["Location", loc],
    ["LinkedIn", p.links?.linkedin],
    ["GitHub", p.links?.github],
    ["Website", p.links?.portfolio],
  ];
  for (const [k, v] of rows) {
    if (!v && (k === "GitHub" || k === "Website")) continue;
    dl.append(make("dt", undefined, k), make("dd", v ? undefined : "missing", v || "Not on your CV"));
  }
  who.append(dl);

  const tl = make("div", "timeline");
  const list = (title: string, entries: Array<[string, string]>) => {
    if (!entries.length) return;
    tl.append(make("h4", undefined, title));
    const ol = make("ol");
    for (const [what, when] of entries) {
      const li = make("li");
      li.append(make("b", undefined, what), make("div", "when", when));
      ol.append(li);
    }
    tl.append(ol);
  };
  list("Experience", p.experience.map((e) => [[e.title, e.company].filter(Boolean).join(" at ") || "Role", span(e.startDate, e.endDate, e.current) + (e.type && e.type !== "job" ? ` · ${e.type}` : "")]));
  list("Education", p.education.map((e) => [(e.field && e.degree?.toLowerCase().includes(e.field.toLowerCase()) ? [e.degree] : [e.degree, e.field]).filter(Boolean).join(", ") + (e.school ? ` · ${e.school}` : ""), span(e.startDate, e.endDate, false) + (e.status === "in progress" ? " · in progress" : "")]));
  list("Projects", (p.projects ?? []).map((x) => [x.name, x.technologies.join(", ")]));
  if (p.skills.length) {
    tl.append(make("h4", undefined, "Skills"));
    const ul = make("ul", "chips");
    for (const sk of p.skills) ul.append(make("li", undefined, sk));
    tl.append(ul);
  }
  view.append(who, tl);
}

function showProfile(p: Profile | null) {
  currentProfile = p;
  showSkills();
  showProfileView(p);
  $<HTMLTextAreaElement>("profile-json").value = p ? JSON.stringify(p, null, 2) : "";
}

/** Setup progress: the numbered steps in the index and the line under the headline. */
function showSetup(s: { ready: boolean; cv: boolean; profile: boolean }) {
  const done: Record<string, boolean> = { connect: s.ready, cv: s.cv, profile: s.profile };
  document.querySelectorAll<HTMLElement>(".dot[data-step]").forEach((d) => (d.dataset.done = String(done[d.dataset.step!])));
  const state = $("setupState");
  const next = !s.ready ? "connect to Claude" : !s.cv ? "add your CV" : !s.profile ? "check your profile" : "";
  state.dataset.ready = String(!next);
  state.textContent = next ? `Next: ${next}.` : "Ready. Open a job application and click Fill in the toolbar.";
}

async function fileToCv(f: File): Promise<CvFile> {
  const buf = new Uint8Array(await f.arrayBuffer());
  let bin = "";
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  const mime =
    f.type ||
    (f.name.endsWith(".pdf")
      ? "application/pdf"
      : f.name.endsWith(".docx")
        ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        : "text/plain");
  return { name: f.name, mime, base64: btoa(bin) };
}

type Backend = "subscription" | "api";

/** What the consent box shows: asked for this way of sending, given (with when), or sending turned off. */
let claude: { use: ClaudeUse; backend: Backend; at: number | null } = { use: "ask", backend: "api", at: null };
function showConsent() {
  const { use, backend, at } = claude;
  $("consentBox").hidden = use !== "ask";
  $("consentText").textContent = CONSENT_TEXT[backend];
  $("consentDone").hidden = use !== "allowed";
  $("consentDoneText").textContent = `You allowed sending to ${backend === "api" ? "Anthropic" : "Claude Code on this computer"}${at ? ` on ${new Date(at).toLocaleDateString()}` : ""}.`;
  $<HTMLInputElement>("noClaude").checked = use === "off";
}
async function refreshConsent() {
  const st = await send<{ backend: Backend; claude: ClaudeUse; claudeConsent: { at: number } | null }>({ type: "af:getState" });
  claude = { use: st.claude, backend: st.backend, at: st.claudeConsent?.at ?? null };
  showConsent();
}
$("consentYes").addEventListener("click", async () => {
  await send({ type: "af:saveSettings", consent: true });
  await refreshConsent();
  flash("keyStatus", "Allowed. Nothing is sent until you read a CV, click Fill or ask for a draft.", "ok");
});
$("consentWithdraw").addEventListener("click", async () => {
  await send({ type: "af:saveSettings", consent: false });
  await refreshConsent();
});
$<HTMLInputElement>("noClaude").addEventListener("change", async (e) => {
  await send({ type: "af:saveSettings", noClaude: (e.target as HTMLInputElement).checked });
  await refreshConsent();
});

function showBackend(b: Backend) {
  document.querySelectorAll<HTMLInputElement>('input[name="backend"]').forEach((r) => (r.checked = r.value === b));
  $("apiKeyRow").hidden = b !== "api";
}

document.querySelectorAll<HTMLInputElement>('input[name="backend"]').forEach((r) =>
  r.addEventListener("change", async () => {
    const backend = r.value as Backend;
    await send({ type: "af:saveSettings", backend });
    showBackend(backend);
    await refreshConsent(); // another way of sending: asked again
    flash("keyStatus", "");
    const st = await send<{ ready: boolean }>({ type: "af:getState" });
    setup.ready = st.ready;
    showSetup(setup);
  }),
);

$("testConn").addEventListener("click", async () => {
  flash("keyStatus", "Checking…");
  try {
    flash("keyStatus", await send<string>({ type: "af:testConnection" }), "ok");
  } catch (e) {
    flash("keyStatus", errText(e), "err");
  }
});

async function init() {
  const s = await send<{
    backend: Backend;
    claude: ClaudeUse;
    claudeConsent: { at: number } | null;
    hasApiKey: boolean;
    cvName: string | null;
    profile: Profile | null;
    extras: Extra[];
    answers: Answer[];
    rememberMode: RememberMode;
    neverRemember: NeverEntry[];
    gpaPolicy: "share" | "never";
    skillCounting: SkillCounting;
    skillOverrides: SkillOverride[];
    activity: ActivityEntry[];
    enabledSites: string[];
    disabledSites: string[];
    vault: Vault;
  }>({
    type: "af:getState",
  });
  counting = s.skillCounting;
  overrides = s.skillOverrides;
  $<HTMLInputElement>("countInternships").checked = counting.internships;
  $<HTMLInputElement>("countProjects").checked = counting.projects;
  showBackend(s.backend);
  claude = { use: s.claude, backend: s.backend, at: s.claudeConsent?.at ?? null };
  showConsent();
  setup = { ready: s.backend === "subscription" || s.hasApiKey, cv: Boolean(s.cvName), profile: Boolean(s.profile) };
  showSetup(setup);
  if (s.cvName) $("cvName").textContent = s.cvName;
  if (s.backend === "api") flash("keyStatus", s.hasApiKey ? "A key is saved." : "No key saved yet.");
  flash("cvStatus", s.cvName ? `Current CV: ${s.cvName}` : "No CV yet.");
  showProfile(s.profile);
  $<HTMLSelectElement>("rememberMode").value = s.rememberMode;
  $<HTMLSelectElement>("gpaPolicy").value = s.gpaPolicy;
  neverRemember = s.neverRemember;
  const box = $("answers");
  const saved = s.answers.filter((a) => a.source === "saved");
  // Suggested screening questions until you've saved your own.
  if (!saved.length) s.extras.forEach((e) => box.append(answerRow(e)));
  for (const a of [...saved, ...s.answers.filter((x) => x.source === "learned").sort((x, y) => y.lastUsed - x.lastUsed)])
    box.append(answerRow({ label: a.question, value: a.answer }, a));
  showNever();
  showActivity(s.activity);
  showSites(s.enabledSites, s.disabledSites);
  showSaved(s.vault ?? EMPTY_VAULT, s.profile);
}

// ---- Saved details ----------------------------------------------------------------------
type FieldSpec = Array<[key: string, placeholder: string]>;
const ADDRESS_FIELDS: FieldSpec = [["label", "Name (e.g. London flat)"], ["line1", "Address line 1"], ["line2", "Address line 2"], ["postalCode", "Postal code"], ["city", "City"], ["region", "Region / state"], ["country", "Country"]];
const NAME_FIELDS: FieldSpec = [["first", "First name"], ["middle", "Middle name"], ["last", "Last name"]];
const VALUE_FIELD = (p: string): FieldSpec => [["value", p]];

function savedRow(spec: FieldSpec, data: Record<string, string>): HTMLElement {
  const row = make("div", "saved");
  row.dataset.id = data.id ?? "";
  for (const [key, ph] of spec) {
    const input = Object.assign(document.createElement("input"), { value: data[key] ?? "", placeholder: ph });
    input.dataset.key = key;
    input.setAttribute("aria-label", ph);
    row.append(input);
  }
  const acts = make("div", "acts");
  const del = Object.assign(document.createElement("button"), { textContent: "Remove", type: "button", className: "quiet" });
  del.addEventListener("click", () => row.remove());
  acts.append(del);
  row.append(acts);
  return row;
}

function readRows(boxId: string): Array<Record<string, string>> {
  return Array.from($(boxId).querySelectorAll<HTMLElement>(".saved")).map((row) => {
    const o: Record<string, string> = { id: row.dataset.id ?? "" };
    row.querySelectorAll<HTMLInputElement>("input").forEach((i) => (o[i.dataset.key!] = i.value.trim()));
    return o;
  });
}

function showSaved(v: Vault, profile: Profile | null) {
  const fill = (boxId: string, spec: FieldSpec, rows: Array<Record<string, string>>) => $(boxId).replaceChildren(...rows.map((r) => savedRow(spec, r)));
  fill("savedAddresses", ADDRESS_FIELDS, v.addresses as unknown as Array<Record<string, string>>);
  fill("savedEmails", VALUE_FIELD("Email"), v.emails as unknown as Array<Record<string, string>>);
  fill("savedPhones", VALUE_FIELD("Phone number"), v.phones as unknown as Array<Record<string, string>>);
  fill("savedNames", NAME_FIELDS, v.names as unknown as Array<Record<string, string>>);
  const l = profile?.location;
  const cv = [l ? [l.addressLine, l.postalCode, l.city, l.country].filter(Boolean).join(", ") : "", profile?.email ?? "", profile?.phone ?? ""].filter(Boolean);
  $("savedFromCv").textContent = cv.length ? `From your CV (always offered first): ${cv.join(" · ")}` : "";
}

$("addAddress").addEventListener("click", () => $("savedAddresses").append(savedRow(ADDRESS_FIELDS, {})));
$("addEmail").addEventListener("click", () => $("savedEmails").append(savedRow(VALUE_FIELD("Email"), {})));
$("addPhone").addEventListener("click", () => $("savedPhones").append(savedRow(VALUE_FIELD("Phone number"), {})));
$("addName").addEventListener("click", () => $("savedNames").append(savedRow(NAME_FIELDS, {})));
$("saveSaved").addEventListener("click", async () => {
  const vault = {
    addresses: readRows("savedAddresses"),
    emails: readRows("savedEmails"),
    phones: readRows("savedPhones"),
    names: readRows("savedNames"),
  } as unknown as Vault;
  try {
    await send({ type: "af:saveSettings", vault });
    const s = await send<{ vault: Vault; profile: Profile | null }>({ type: "af:getState" });
    showSaved(s.vault, s.profile);
    flash("savedStatus", "Saved.", "ok");
  } catch (e) {
    flash("savedStatus", errText(e), "err");
  }
});

function showSites(enabled: string[], disabled: string[]) {
  const ul = $("siteList");
  ul.replaceChildren();
  const rows: Array<[string, boolean]> = [...enabled.map((x) => [x, true] as [string, boolean]), ...disabled.map((x) => [x, false] as [string, boolean])];
  if (!rows.length) {
    ul.append(make("li", "muted small", "No changes yet: on for applicant tracking systems, off everywhere else."));
    return;
  }
  for (const [site, on] of rows) {
    const li = make("li");
    const reset = make("button", "quiet", on ? "Turn off" : "Turn back on");
    reset.addEventListener("click", async () => {
      const e = enabled.filter((x) => x !== site);
      const d = disabled.filter((x) => x !== site);
      await send({ type: "af:saveSettings", enabledSites: e, disabledSites: d });
      showSites(e, d);
    });
    li.append(make("span", undefined, `${site}: ${on ? "on (you turned it on)" : "off (you turned it off)"}`), reset);
    ul.append(li);
  }
}

const KIND: Record<ActivityEntry["kind"], string> = { cv: "CV read", fill: "Page filled", draft: "Draft written", list: "Field list" };

function showActivity(list: ActivityEntry[]) {
  const ol = $("activityList");
  ol.replaceChildren();
  if (!list.length) {
    ol.append(make("li", "empty", "Nothing yet. Fills, drafts and CV reads will be listed here."));
    return;
  }
  for (const a of list) {
    const li = make("li");
    const head = make("div", "act-head");
    head.append(make("b", undefined, KIND[a.kind]), make("span", "act-site", a.site), make("time", "act-time", new Date(a.time).toLocaleString()));
    li.append(head, make("p", undefined, a.summary), make("p", "act-sent", `Sent to Claude: ${a.sent}`));
    ol.append(li);
  }
}

// ---- Delete all data: asked here in the page, then everything the extension keeps is cleared --
$("deleteAll").addEventListener("click", () => {
  $("deleteConfirm").hidden = false;
  $("deleteYes").focus();
});
$("deleteNo").addEventListener("click", () => {
  $("deleteConfirm").hidden = true;
  $("deleteAll").focus();
});
$("deleteYes").addEventListener("click", async () => {
  try {
    await send({ type: "af:deleteAll" });
  } catch (e) {
    flash("deleteStatus", e instanceof Error ? e.message : String(e), "err");
    return;
  }
  $("deleteConfirm").hidden = true;
  // Back to the first-run page: nothing saved, nothing set up.
  $("answers").replaceChildren();
  $("cvName").textContent = "Choose your CV";
  $<HTMLInputElement>("apiKey").value = "";
  await init();
  flash("deleteStatus", "Everything is deleted.", "ok");
});

$("clearActivity").addEventListener("click", async () => {
  await send({ type: "af:saveSettings", activity: [] });
  showActivity([]);
  flash("activityStatus", "Cleared.", "ok");
});

$("saveKey").addEventListener("click", async () => {
  const key = $<HTMLInputElement>("apiKey").value.trim();
  await send({ type: "af:saveSettings", apiKey: key || null });
  $<HTMLInputElement>("apiKey").value = "";
  flash("keyStatus", key ? "Key saved." : "Key removed.", key ? "ok" : "");
  setup.ready = Boolean(key);
  showSetup(setup);
});

let chosen: File | null = null;
async function readCv() {
  const f = chosen ?? $<HTMLInputElement>("cvFile").files?.[0];
  if (!f) return flash("cvStatus", "Choose your CV file first.", "err");
  // Claude reads the CV: only once the candidate allowed it, here in Settings.
  if (claude.use !== "allowed") {
    flash("cvStatus", claude.use === "off" ? "Sending to Claude is off, so Claude can't read your CV. Type your profile in below, or turn sending back on." : "Allow sending to Claude first (Connect to Claude, above), then read your CV.", "err");
    if (claude.use === "ask") {
      $("consentBox").scrollIntoView?.({ block: "center" });
      $("consentYes").focus();
    }
    return;
  }
  const btn = $<HTMLButtonElement>("importCv");
  btn.disabled = true;
  flash("cvStatus", "Claude is reading your CV. This takes about a minute.");
  try {
    const profile = await send<Profile>({ type: "af:importCv", cv: await fileToCv(f) });
    showProfile(profile);
    Object.assign(setup, { cv: true, profile: true });
    showSetup(setup);
    flash("cvStatus", `Read ${f.name}. Check your profile below.`, "ok");
  } catch (e) {
    flash("cvStatus", errText(e), "err");
  } finally {
    btn.disabled = false;
  }
}
function choose(f: File | undefined) {
  if (!f) return;
  chosen = f;
  $("cvName").textContent = f.name;
  void readCv();
}
$("importCv").addEventListener("click", (e) => {
  e.preventDefault(); // inside the drop zone's label: don't open the file picker again
  void readCv();
});
$<HTMLInputElement>("cvFile").addEventListener("change", (e) => choose((e.target as HTMLInputElement).files?.[0]));
const drop = $("drop");
drop.addEventListener("dragover", (e) => {
  e.preventDefault();
  drop.classList.add("over");
});
drop.addEventListener("dragleave", () => drop.classList.remove("over"));
drop.addEventListener("drop", (e) => {
  e.preventDefault();
  drop.classList.remove("over");
  choose(e.dataTransfer?.files?.[0]);
});

// Highlight the section in view in the index.
const navLinks = Array.from(document.querySelectorAll<HTMLAnchorElement>("a.nav"));
const sectionObserver = new IntersectionObserver(
  (entries) => {
    for (const en of entries) {
      if (!en.isIntersecting) continue;
      for (const a of navLinks) a.setAttribute("aria-current", String(a.hash === `#${en.target.id}`));
    }
  },
  { rootMargin: "-30% 0px -60% 0px" },
);
document.querySelectorAll("section.sect").forEach((s) => sectionObserver.observe(s));

$("saveProfile").addEventListener("click", async () => {
  try {
    // Older profile JSON (pasted or kept from v0.1) is upgraded before it's checked.
    const profile = ProfileSchema.parse(migrateProfile(JSON.parse($<HTMLTextAreaElement>("profile-json").value)));
    await send({ type: "af:saveSettings", profile });
    showProfile(profile);
    flash("profileStatus", "Saved.", "ok");
  } catch (e) {
    flash("profileStatus", `Not saved: ${errText(e).slice(0, 200)}`, "err");
  }
});

$("addAnswer").addEventListener("click", () => $("answers").append(answerRow({ label: "", value: "" })));
$("saveAnswers").addEventListener("click", async () => {
  try {
    await saveRows(answerRows);
    flash("answersStatus", "Saved.", "ok");
  } catch (e) {
    flash("answersStatus", `Not saved: ${errText(e)}`, "err");
  }
});
for (const id of ["countInternships", "countProjects"])
  $(id).addEventListener("change", async () => {
    overrides = readOverrides();
    counting = { internships: $<HTMLInputElement>("countInternships").checked, projects: $<HTMLInputElement>("countProjects").checked };
    await send({ type: "af:saveSettings", skillCounting: counting });
    showSkills();
    flash("skillsStatus", "Saved.", "ok");
  });
$("addSkill").addEventListener("click", () => {
  const name = $<HTMLInputElement>("newSkill").value.trim();
  if (!name) return;
  overrides = readOverrides();
  extraSkills.push(name);
  $<HTMLInputElement>("newSkill").value = "";
  showSkills();
});
$("saveSkills").addEventListener("click", async () => {
  overrides = readOverrides();
  await send({ type: "af:saveSettings", skillOverrides: overrides });
  flash("skillsStatus", overrides.length ? `Saved. Your numbers are used for ${overrides.length} skill${overrides.length > 1 ? "s" : ""}.` : "Saved.", "ok");
});
$("gpaPolicy").addEventListener("change", async () => {
  await send({ type: "af:saveSettings", gpaPolicy: $<HTMLSelectElement>("gpaPolicy").value as "share" | "never" });
  flash("profileStatus", "Saved.", "ok");
});
$("rememberMode").addEventListener("change", async () => {
  await send({ type: "af:saveSettings", rememberMode: $<HTMLSelectElement>("rememberMode").value as RememberMode });
  flash("answersStatus", "Saved.", "ok");
});

init().catch((e) => flash("cvStatus", String(e)));
