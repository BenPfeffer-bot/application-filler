/**
 * Repeating sections: "Work Experience 1, 2, …" and "Education 1, …" blocks with an "Add" /
 * "Add Another" button, as on Workday. Found structurally (no tenant-specific ids): adds blocks
 * until there is one per profile entry, and tells each field which profile entry it stands for.
 */
import { findElements, resolveLabel, type FieldDescriptor } from "./fields.ts";
import type { Profile } from "./profile.ts";

export type SectionKind = "experience" | "education";

export interface RepeatingSection {
  kind: SectionKind;
  label: string;
  addButton: HTMLElement;
  /** One element per block, in page order (block 0 = most recent entry). */
  blocks: HTMLElement[];
}

const CONTROLS = 'input:not([type="hidden"]):not([type="button"]):not([type="submit"]),select,textarea,[role="combobox"]';
const HEADINGS = "h1,h2,h3,h4,h5,h6,legend";
// Words are matched with Unicode-aware boundaries so accented languages work ("Ajouter", "Hinzufügen").
const word = (alts: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${alts})(?![\\p{L}\\p{N}])`, "iu");
/** "Add" in the languages applicant tracking systems are commonly shown in. */
const ADD_VERB =
  "add|ajouter|hinzufügen|hinzufuegen|añadir|anadir|agregar|aggiungi|toevoegen|adicionar|incluir|lägg till|tilføj|legg til|lisää|dodaj|přidat|adaugă|追加|添加|新增";
/** A button whose whole text is an "add" action: "Add", "Add Another", "Ajouter un autre", "Weitere hinzufügen". */
const ADD_TEXT = new RegExp(`^\\+?\\s*(?:(?:${ADD_VERB})(?:\\s+[\\p{L}'’ /-]{0,40})?|[\\p{L}'’ -]{0,30}\\s(?:hinzufügen|hinzufuegen|toevoegen|lägg till|legg til|tilføj))\\s*\\+?$`, "iu");
/** Navigation and destructive buttons are never clicked, whatever else they say. */
const NEVER_CLICK = word(
  [
    "next|continue|submit|save|apply|send|review|finish|delete|remove|upload|sign|log ?in",
    "suivant|continuer|soumettre|envoyer|enregistrer|sauvegarder|postuler|valider|terminer|supprimer|retirer|télécharger|importer|connexion",
    "weiter|fortfahren|absenden|senden|speichern|bewerben|überprüfen|löschen|entfernen|hochladen|anmelden",
    "siguiente|continuar|enviar|guardar|postular|revisar|eliminar|borrar|quitar|subir|cargar",
    "avanti|continua|invia|salva|candidati|elimina|rimuovi|carica",
    "volgende|doorgaan|verzenden|opslaan|solliciteren|verwijderen|uploaden",
    "próximo|proximo|salvar|candidatar|excluir|remover",
    // attachments: "Add a file" / "Ajouter un fichier" open a file picker, not a block
    "files?|fichiers?|pièces? jointes?|attachments?|datei(en)?|anhang|archivos?|adjunto|allegat[oi]|bestand(en)?|anexo|cv|r[ée]sum[ée]s?|lebenslauf|documents?",
  ].join("|"),
);
const EDUCATION = /educat|educac|educaç|school|universit|college|degree|academic|qualification|ausbildung|studium|bildung|formation|étude|etude|scolarit|diplôm|estudios|formación|formacion|istruzione|opleiding|educação|educacao/i;
const EXPERIENCE = /experience|employment|work history|employer|\bjobs?\b|position|career|berufserfahrung|berufliche|arbeitserfahrung|exp[ée]rience|emploi|experiencia|laboral|empleo|esperienz|lavorativ|werkervaring|ervaring|experiência|experiencia/i;

const text = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const hasControls = (el: Element) => Boolean(el.querySelector(CONTROLS)) || el.matches(CONTROLS);

function isShown(el: HTMLElement): boolean {
  const win = el.ownerDocument.defaultView;
  for (let n: HTMLElement | null = el; n; n = n.parentElement) {
    if (n.hidden) return false;
    const s = win?.getComputedStyle(n);
    if (s && (s.display === "none" || s.visibility === "hidden")) return false;
  }
  return true;
}

function isAddButton(el: HTMLElement): boolean {
  if ((el as HTMLButtonElement).disabled || el.getAttribute("aria-disabled") === "true" || !isShown(el)) return false;
  const t = text(el);
  const aria = el.getAttribute("aria-label") ?? "";
  if (NEVER_CLICK.test(t) || NEVER_CLICK.test(aria)) return false;
  return el.getAttribute("data-automation-id") === "add-button" || ADD_TEXT.test(t) || ADD_TEXT.test(aria);
}

function kindOf(...texts: string[]): SectionKind | null {
  for (const t of texts) {
    if (!t) continue;
    if (EDUCATION.test(t)) return "education";
    if (EXPERIENCE.test(t)) return "experience";
  }
  return null;
}

/** Structural fingerprint of a block: its control labels, ignoring numbers ("Job Title", "Company", …). */
function shape(block: Element): string {
  return Array.from(block.querySelectorAll<HTMLElement>(CONTROLS))
    .map((c) => {
      const base = `${c.tagName}:${c.getAttribute("type") ?? ""}`;
      if (c.matches("input,select,textarea")) return `${base}:${resolveLabel(c as HTMLInputElement).toLowerCase().replace(/\d+/g, "")}`;
      return base;
    })
    .join("|");
}

/** Blocks are often wrapped in one list element; look inside it when its children are look-alikes. */
function unwrap(blocks: HTMLElement[]): HTMLElement[] {
  while (blocks.length === 1) {
    const kids = Array.from(blocks[0].children).filter((c): c is HTMLElement => hasControls(c));
    if (kids.length < 2 || new Set(kids.map(shape)).size !== 1) break;
    blocks = kids;
  }
  return blocks;
}

function ariaName(el: Element): string {
  const by = el.getAttribute("aria-labelledby");
  const named = by
    ? by
        .split(/\s+/)
        .map((id) => text(el.ownerDocument.getElementById(id)))
        .join(" ")
    : "";
  return named || el.getAttribute("aria-label") || "";
}

/**
 * Walk up from an add button until we reach the level where its section lives: the blocks are
 * the earlier siblings that hold form controls, back to the section heading.
 */
function sectionFor(btn: HTMLElement): { blocks: HTMLElement[]; heading: string; container: HTMLElement } | null {
  let child: HTMLElement = btn;
  for (let a = btn.parentElement, depth = 0; a && depth < 5; child = a, a = a.parentElement, depth++) {
    const blocks: HTMLElement[] = [];
    let heading = "";
    for (let s = child.previousElementSibling as HTMLElement | null; s; s = s.previousElementSibling as HTMLElement | null) {
      if (s.matches(HEADINGS) || (!hasControls(s) && s.querySelector(HEADINGS))) {
        heading = text(s);
        break;
      }
      if (!hasControls(s)) continue;
      if (Array.from(s.querySelectorAll<HTMLElement>("button,[role=button]")).some(isAddButton)) break; // another section
      blocks.unshift(s);
    }
    if (blocks.length || heading) return { blocks: unwrap(blocks.filter(isShown)), heading, container: a };
    if (ariaName(a)) return { blocks: [], heading: "", container: a };
  }
  return null;
}

export function findSections(doc: Document): RepeatingSection[] {
  const out: RepeatingSection[] = [];
  for (const btn of Array.from(doc.querySelectorAll<HTMLElement>('button,[role="button"],a'))) {
    if (!isAddButton(btn)) continue;
    const s = sectionFor(btn);
    if (!s) continue;
    const kind = kindOf(text(btn), btn.getAttribute("aria-label") ?? "", s.heading, ariaName(s.container), s.container.getAttribute("data-automation-id") ?? "");
    if (!kind || out.some((o) => o.kind === kind)) continue; // one section per kind: the first wins
    out.push({ kind, label: s.heading || ariaName(s.container) || (kind === "education" ? "Education" : "Work Experience"), addButton: btn, blocks: s.blocks });
  }
  return out;
}

export function wanted(profile: Profile): Record<SectionKind, number> {
  return { experience: profile.experience.length, education: profile.education.length };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Resolve when `done()` holds after a DOM change, or after `timeoutMs`. */
function waitFor(doc: Document, done: () => boolean, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    if (done()) return resolve(true);
    const obs = new MutationObserver(() => {
      if (done()) finish(true);
    });
    const timer = setTimeout(() => finish(done()), timeoutMs);
    function finish(ok: boolean) {
      obs.disconnect();
      clearTimeout(timer);
      resolve(ok);
    }
    obs.observe(doc.documentElement, { childList: true, subtree: true });
  });
}

/**
 * Click a section's add button. A plain <button> inside a <form> is a submit button by default,
 * so any submission the click would trigger is cancelled: adding a block must never submit.
 */
async function clickAdd(doc: Document, btn: HTMLElement) {
  const block = (e: Event) => e.preventDefault();
  doc.addEventListener("submit", block, true);
  try {
    btn.click();
  } finally {
    setTimeout(() => doc.removeEventListener("submit", block, true), 0);
  }
}

/**
 * Add blocks until each experience/education section has one per profile entry. Returns how
 * many blocks were added per kind. Existing blocks are never removed.
 */
export async function expandSections(doc: Document, profile: Profile, timeoutMs = 3000): Promise<Record<SectionKind, number>> {
  const want = wanted(profile);
  const added: Record<SectionKind, number> = { experience: 0, education: 0 };
  const tries: Record<SectionKind, number> = { experience: 0, education: 0 };
  for (;;) {
    const s = findSections(doc).find((x) => x.blocks.length < want[x.kind] && tries[x.kind] < want[x.kind]);
    if (!s) break;
    tries[s.kind]++;
    const before = s.blocks.length;
    await clickAdd(doc, s.addButton);
    const grew = await waitFor(doc, () => (findSections(doc).find((x) => x.kind === s.kind)?.blocks.length ?? 0) > before, timeoutMs);
    if (!grew) break; // the button didn't add a block: stop rather than click blindly
    added[s.kind]++;
    await sleep(50); // let widgets inside the new block finish rendering
  }
  return added;
}

export interface BlockNote {
  kind: SectionKind;
  label: string;
  index: number;
  /** First field in the block, so the review panel can jump to it. */
  fieldId: string;
}

/**
 * Tag fields inside repeating blocks with the profile entry they stand for. Returns the blocks
 * beyond the profile's entries (left for the candidate to delete; never removed for them).
 */
export function annotateBlocks(doc: Document, fields: FieldDescriptor[], profile: Profile): BlockNote[] {
  const want = wanted(profile);
  const extras: BlockNote[] = [];
  const elements = new Map(fields.map((f) => [f, findElements(doc, f.id)[0]]));
  for (const s of findSections(doc)) {
    s.blocks.forEach((block, index) => {
      const inBlock = fields.filter((f) => elements.get(f) && block.contains(elements.get(f)!));
      for (const f of inBlock) f.block = { kind: s.kind, index, extra: index >= want[s.kind] };
      if (index >= want[s.kind] && inBlock.length) extras.push({ kind: s.kind, label: `${s.label} ${index + 1}`, index, fieldId: inBlock[0].id });
    });
  }
  return extras;
}
