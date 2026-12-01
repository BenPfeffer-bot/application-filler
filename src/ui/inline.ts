/**
 * Inline helper: a small card under the focused field (like a password manager's), shown on
 * pages the candidate has filled. It says where a value came from, offers undo, and is where
 * open-question drafts are written, reviewed and inserted. Shadow DOM, DOM APIs only (page text
 * is untrusted), and it never takes focus away from the field.
 */
import type { Limit, Tone, Variant } from "../core/drafts.ts";
import { countWords } from "../core/drafts.ts";
import { FIELD_ATTR } from "../core/fields.ts";
import { undoFailedText, type ReviewItem } from "../core/review.ts";
import { shadowMode, userOnly } from "./guard.ts";

export interface DraftView {
  phase: "idle" | "loading" | "ready" | "error";
  text: string;
  basedOn: string[];
  trimmed: boolean;
  error: string;
  tone: Tone;
}

export const EMPTY_DRAFT: DraftView = { phase: "idle", text: "", basedOn: [], trimmed: false, error: "", tone: "direct" };

export interface InlineHandlers {
  item(fieldId: string): ReviewItem | undefined;
  element(fieldId: string): HTMLElement | null;
  draft(fieldId: string): DraftView;
  requestDraft(fieldId: string, variant: Variant, tone: Tone): void;
  insert(fieldId: string): void;
  undo(fieldId: string): void;
}

export interface InlineController {
  /** Redraw the card (state changed elsewhere). */
  refresh(): void;
  /** Show the card under a field now. */
  open(fieldId: string): void;
  stop(): void;
}

const HOST_ID = "application-filler-inline";

/** Card styles, shared with the suggestion card (ui/suggestCard.ts). */
export const CARD_CSS = `
:host { all: initial; }
.card {
  --bg: #ffffff; --fg: #17181c; --muted: #5f6470; --line: #e3e5ea; --soft: #f5f6f8;
  --blue: #2563eb; --blue-bg: #e0eaff; --violet: #6d28d9; --violet-bg: #efe9ff; --amber: #a35a07; --amber-bg: #fff3d6; --red: #b91c1c;
  position: fixed; z-index: 2147483647; box-sizing: border-box;
  background: var(--bg); color: var(--fg); border: 1px solid var(--line); border-radius: 12px;
  box-shadow: 0 10px 30px rgba(15, 18, 30, .16), 0 2px 6px rgba(15, 18, 30, .08);
  font: 13px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; padding: 10px 12px 12px;
  animation: in .12s ease-out;
}
@keyframes in { from { opacity: 0; transform: translateY(-4px); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) { .card { animation: none; } }
@media (prefers-color-scheme: dark) {
  .card { --bg: #1b1c21; --fg: #eceef2; --muted: #a3a7b1; --line: #33363e; --soft: #25272d;
    --blue: #86a9ff; --blue-bg: #1f2d4d; --violet: #c4b5fd; --violet-bg: #2f2552; --amber: #fbbf24; --amber-bg: #3a2e10; --red: #f87171; }
}
.top { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
.logo { width: 18px; height: 18px; border-radius: 5px; background: linear-gradient(135deg, #4f46e5, #7c3aed); display: grid; place-items: center; color: #fff; font-size: 11px; font-weight: 700; flex: none; }
.title { font-weight: 600; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.chip { font-size: 11px; padding: 1px 8px; border-radius: 999px; white-space: nowrap; }
.chip.cv { background: var(--blue-bg); color: var(--blue); }
.chip.answer { background: var(--soft); color: var(--fg); border: 1px solid var(--line); }
.chip.inferred, .chip.check { background: var(--amber-bg); color: var(--amber); }
.chip.open, .chip.draft { background: var(--violet-bg); color: var(--violet); }
.chip.needs { background: var(--soft); color: var(--red); }
.x { background: none; border: 0; color: var(--muted); font-size: 16px; line-height: 1; padding: 2px 4px; border-radius: 6px; cursor: pointer; }
.x:hover, .x:focus-visible { color: var(--fg); background: var(--soft); outline: none; }
p { margin: 0 0 8px; color: var(--muted); }
.reason { color: var(--amber); }
.err { color: var(--red); }
.value { color: var(--fg); background: var(--soft); border-radius: 8px; padding: 6px 8px; margin: 0 0 8px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.draft { white-space: pre-wrap; color: var(--fg); background: var(--soft); border: 1px solid var(--line); border-radius: 8px; padding: 8px 10px; max-height: 190px; overflow: auto; margin: 0 0 6px; }
.meta { display: flex; justify-content: space-between; gap: 8px; font-size: 11.5px; color: var(--muted); margin: 0 0 8px; }
.meta .over { color: var(--red); }
details { font-size: 11.5px; color: var(--muted); margin: -2px 0 8px; }
details summary { cursor: pointer; }
details ul { margin: 4px 0 0; padding-left: 18px; }
.row { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
button.b { font: inherit; font-size: 12.5px; cursor: pointer; border-radius: 8px; padding: 5px 10px; border: 1px solid var(--line); background: var(--bg); color: var(--fg); }
button.b:hover:not(:disabled) { background: var(--soft); }
button.b:focus-visible { outline: 2px solid var(--blue); outline-offset: 1px; }
button.b:disabled { opacity: .5; cursor: default; }
button.primary { background: var(--violet); border-color: var(--violet); color: #fff; }
button.primary:hover:not(:disabled) { background: var(--violet); filter: brightness(1.08); }
@media (prefers-color-scheme: dark) { button.primary { color: #17181c; } }
.tones { display: inline-flex; border: 1px solid var(--line); border-radius: 8px; overflow: hidden; margin-left: auto; }
.tones button { font: inherit; font-size: 11.5px; border: 0; background: none; color: var(--muted); padding: 4px 8px; cursor: pointer; }
.tones button[aria-pressed="true"] { background: var(--violet-bg); color: var(--violet); font-weight: 600; }
.tones button:focus-visible { outline: 2px solid var(--blue); outline-offset: -2px; }
.spin { display: inline-block; width: 12px; height: 12px; border: 2px solid var(--violet-bg); border-top-color: var(--violet); border-radius: 50%; animation: s .8s linear infinite; vertical-align: -2px; margin-right: 6px; }
@keyframes s { to { transform: rotate(360deg); } }
`;

const SOURCE: Record<string, [string, string]> = {
  cv: ["cv", "From your CV"],
  answer: ["answer", "Your saved answer"],
  inferred: ["inferred", "Claude's suggestion"],
};

function limitText(text: string, limit: Limit | undefined): { text: string; over: boolean } {
  const parts: string[] = [];
  let over = false;
  if (limit?.chars) {
    parts.push(`${text.length} / ${limit.chars} characters`);
    over ||= text.length > limit.chars;
  }
  if (limit?.words) {
    const w = countWords(text);
    parts.push(`${w} / ${limit.words} words`);
    over ||= w > limit.words;
  }
  if (!parts.length) parts.push(`${countWords(text)} words`);
  return { text: parts.join(" · "), over };
}

export function startInline(doc: Document, h: InlineHandlers): InlineController {
  doc.getElementById(HOST_ID)?.remove();
  const host = doc.createElement("div");
  host.id = HOST_ID;
  const root = host.attachShadow({ mode: shadowMode() });
  const style = doc.createElement("style");
  style.textContent = CARD_CSS;
  const card = doc.createElement("div");
  card.className = "card";
  card.setAttribute("role", "dialog");
  card.setAttribute("aria-label", "Application Filler");
  card.hidden = true;
  root.append(style, card);
  (doc.body ?? doc.documentElement).append(host);

  let current: string | null = null;
  let frame = 0;

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
    const e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const button = (label: string, fn: () => void, cls = "b", disabled = false) => {
    const b = el("button", cls, label);
    b.type = "button";
    b.disabled = disabled;
    b.addEventListener("click", userOnly(fn));
    return b;
  };

  function place() {
    if (!current) return;
    const anchor = h.element(current);
    const r = anchor?.getBoundingClientRect();
    if (!anchor || !r || (r.width === 0 && r.height === 0)) return hide();
    const win = doc.defaultView!;
    const width = Math.min(Math.max(r.width, 320), 440, win.innerWidth - 16);
    card.style.width = `${width}px`;
    const left = Math.max(8, Math.min(r.left, win.innerWidth - width - 8));
    const height = card.offsetHeight || 160;
    const below = r.bottom + 6;
    const top = below + height > win.innerHeight - 8 && r.top - height - 6 > 8 ? r.top - height - 6 : below;
    card.style.left = `${left}px`;
    card.style.top = `${top}px`;
  }
  const schedule = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(place);
  };

  function tones(id: string, d: DraftView, busy: boolean) {
    const box = el("div", "tones");
    box.setAttribute("role", "group");
    box.setAttribute("aria-label", "Tone");
    for (const [tone, label] of [["direct", "Direct"], ["warm", "Warm"], ["formal", "Formal"]] as Array<[Tone, string]>) {
      const b = el("button", undefined, label);
      b.type = "button";
      b.disabled = busy;
      b.setAttribute("aria-pressed", String(d.tone === tone));
      b.title = `Write it in a ${label.toLowerCase()} tone`;
      b.addEventListener(
        "click",
        userOnly(() => {
          if (d.tone === tone && d.phase === "idle") return;
          h.requestDraft(id, "default", tone);
        }),
      );
      box.append(b);
    }
    return box;
  }

  function openBody(id: string, it: ReviewItem) {
    const d = h.draft(id);
    const busy = d.phase === "loading";
    const parts: HTMLElement[] = [];
    const showDraft = d.phase === "ready" && !(it.inserted && d.text === it.value);
    if (it.inserted && !showDraft && !busy)
      parts.push(el("p", undefined, "Draft inserted. It's a starting point: make it yours before you submit."));
    if (d.phase === "idle" && !it.inserted) {
      const lim = it.limit?.chars ? ` Limit: ${it.limit.chars} characters.` : it.limit?.words ? ` Limit: ${it.limit.words} words.` : "";
      parts.push(el("p", undefined, `Claude can write a first draft from your CV and this job posting. You read it before it goes in.${lim}`));
    }
    if (busy) {
      const p = el("p");
      p.setAttribute("aria-live", "polite");
      p.append(el("span", "spin"), doc.createTextNode("Drafting… this can take up to 20 seconds."));
      parts.push(p);
    }
    if (d.phase === "error") {
      const p = el("p", "err", d.error || "Couldn't write a draft.");
      p.setAttribute("role", "alert");
      parts.push(p);
    }
    if (showDraft) {
      parts.push(el("div", "draft", d.text));
      const meta = el("div", "meta");
      const lt = limitText(d.text, it.limit);
      meta.append(el("span", lt.over ? "over" : undefined, lt.text), el("span", undefined, d.trimmed ? "Cut to fit the limit" : "Draft: edit me"));
      parts.push(meta);
      if (d.basedOn.length) {
        const det = el("details");
        det.append(el("summary", undefined, `Based on ${d.basedOn.length} fact${d.basedOn.length > 1 ? "s" : ""} from your profile`));
        const ul = el("ul");
        for (const b of d.basedOn) ul.append(el("li", undefined, b));
        det.append(ul);
        parts.push(det);
      }
    }
    const actions = el("div", "row");
    if (showDraft) actions.append(button(it.inserted ? "Replace" : "Insert", () => h.insert(id), "b primary"));
    else if (!it.inserted) actions.append(button(d.phase === "error" ? "Try again" : "✦ Draft an answer", () => h.requestDraft(id, "default", d.tone), "b primary", busy));
    if (it.inserted && it.undoable) actions.append(button("Undo", () => h.undo(id)));
    if (it.undoFailed) parts.push(el("p", "reason", undoFailedText(!!it.list)));
    if (d.text || it.inserted) {
      actions.append(button("Shorter", () => h.requestDraft(id, "shorter", d.tone), "b", busy));
      actions.append(button("More specific", () => h.requestDraft(id, "specific", d.tone), "b", busy));
    }
    actions.append(tones(id, d, busy));
    parts.push(actions);
    return parts;
  }

  function render() {
    if (!current) return;
    const id = current;
    const it = h.item(id);
    if (!it) return hide();
    const top = el("div", "top");
    top.append(el("span", "logo", "A"), el("span", "title", it.label));
    const chip =
      it.status === "open"
        ? it.inserted
          ? ["draft", "Draft: edit me"]
          : ["open", "Open question"]
        : it.status === "needs"
          ? ["needs", "Needs you"]
          : it.status === "check"
            ? ["check", "Check this"]
            : (SOURCE[it.origin ?? ""] ?? ["cv", "Filled"]);
    top.append(el("span", `chip ${chip[0]}`, chip[1]));
    const x = button("×", hide, "x");
    x.setAttribute("aria-label", "Close");
    top.append(x);
    const parts: HTMLElement[] = [top];
    if (it.status === "open") parts.push(...openBody(id, it));
    else if (it.status === "needs") {
      parts.push(el("p", undefined, it.reason ?? "Not in your CV or saved answers."));
      parts.push(el("p", undefined, "Type your answer here. You can have it remembered for the next application."));
    } else {
      if (it.value) parts.push(el("div", "value", it.value));
      if (it.status === "check" && it.reason) parts.push(el("p", "reason", it.reason));
      const actions = el("div", "row");
      if (it.undoable) actions.append(button("Undo", () => h.undo(id)));
      else if (!it.undoFailed) parts.push(el("p", undefined, "Change this one on the page if it's wrong."));
      if (it.origin && SOURCE[it.origin] && it.status === "check") actions.append(el("span", "chip " + SOURCE[it.origin][0], SOURCE[it.origin][1]));
      if (actions.childElementCount) parts.push(actions);
    }
    card.replaceChildren(...parts);
    card.hidden = false;
    place();
  }

  function show(id: string) {
    current = id;
    render();
  }
  function hide() {
    current = null;
    card.hidden = true;
  }

  const inCard = (e: Event) => e.composedPath().includes(host);
  const onFocus = (e: Event) => {
    if (inCard(e)) return;
    const id = (e.target as Element | null)?.closest?.(`[${FIELD_ATTR}]`)?.getAttribute(FIELD_ATTR);
    if (id && h.item(id)) show(id);
    else hide();
  };
  // Keep focus in the field while the candidate uses the card.
  const keepFocus = (e: Event) => {
    if (inCard(e) && !(e.composedPath()[0] as Element).closest?.("summary,.draft")) e.preventDefault();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape" && current) hide();
  };
  doc.addEventListener("focusin", onFocus, true);
  doc.addEventListener("mousedown", keepFocus, true);
  doc.addEventListener("keydown", onKey, true);
  doc.defaultView?.addEventListener("scroll", schedule, true);
  doc.defaultView?.addEventListener("resize", schedule);

  return {
    refresh: render,
    open: show,
    stop() {
      doc.removeEventListener("focusin", onFocus, true);
      doc.removeEventListener("mousedown", keepFocus, true);
      doc.removeEventListener("keydown", onKey, true);
      doc.defaultView?.removeEventListener("scroll", schedule, true);
      doc.defaultView?.removeEventListener("resize", schedule);
      host.remove();
    },
  };
}
