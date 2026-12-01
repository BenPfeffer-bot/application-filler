/**
 * In-page review panel shown after a fill. Lives in a shadow root so page CSS can't
 * reach it and field extraction never sees it. Built with DOM APIs only (labels come from
 * untrusted pages, so never innerHTML).
 */
import type { CapturedAnswer } from "../core/answers.ts";
import { undoFailedText, type ReviewItem, type ReviewStatus } from "../core/review.ts";
import { shadowMode, userOnly } from "./guard.ts";

export interface PanelHandlers {
  onFocus(fieldId: string): void;
  /** Put one field back: false when it couldn't be. May take a while (a dropdown is chosen in again). */
  onUndo(fieldId: string): boolean | Promise<boolean>;
  /** Put everything back; the ids that couldn't be. */
  onUndoAll(): string[] | Promise<string[]>;
  /** What a field shows on the page now (null when unknown): a row undo didn't put back shows that. */
  shownNow?(fieldId: string): string | null;
  /** Answer memory: save the pending answers; `always` also switches to remembering automatically. */
  onRemember?(answers: CapturedAnswer[], always: boolean): Promise<{ saved: number; kept: boolean }>;
  /** Open questions: go to the field and start a draft there (the inline helper shows it). */
  onDraft?(fieldId: string): void;
  /** Any change to the items (undo, a draft inserted), so the inline helper can redraw. */
  onChange?(): void;
}

/** What the panel shows about answer memory. */
export type RememberView =
  | { mode: "ask"; pending: CapturedAnswer[] }
  /** `kept`: nothing was stored, because Settings already answers what the candidate answered. */
  | { mode: "always"; saved: number; kept?: boolean }
  | { mode: "never" };

/** Multi-step applications (Workday): where the candidate is, and a way to fill the next step. */
export interface StepView {
  text: string;
  action?: { label: string; run(): void };
}

export interface PanelController {
  setRemember(view: RememberView): void;
  setStep(view: StepView | null): void;
  /** The panel holds the review state; the inline helper reads and changes it through these. */
  getItem(fieldId: string): ReviewItem | undefined;
  updateItem(fieldId: string, patch: Partial<ReviewItem>): void;
  undo(fieldId: string): Promise<void>;
}

const HOST_ID = "application-filler-review";

const CSS = `
:host { all: initial; }
.panel {
  --bg: #ffffff; --fg: #1c1d21; --muted: #62656e; --line: #e2e4e9; --row: #f6f7f9;
  --blue: #2563eb; --violet: #6d28d9; --violet-bg: #ede9fe; --amber: #b45309; --amber-bg: #fef3c7; --red: #b91c1c; --red-bg: #fee2e2; --blue-bg: #dbeafe;
  position: fixed; right: 16px; bottom: 16px; z-index: 2147483647;
  width: min(360px, calc(100vw - 32px)); max-height: min(70vh, 560px);
  display: flex; flex-direction: column;
  background: var(--bg); color: var(--fg); border: 1px solid var(--line); border-radius: 10px;
  box-shadow: 0 12px 32px rgba(0,0,0,.18); font: 13px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif;
}
@media (prefers-color-scheme: dark) {
  .panel { --bg: #1b1c20; --fg: #e8e9ec; --muted: #a0a3ab; --line: #34363c; --row: #24262b;
    --blue: #7aa7ff; --violet: #c4b5fd; --violet-bg: #2e2350; --amber: #fbbf24; --amber-bg: #3a2e10; --red: #f87171; --red-bg: #3b1717; --blue-bg: #1c2b4a; }
}
header { display: flex; align-items: center; gap: 8px; padding: 10px 12px; border-bottom: 1px solid var(--line); cursor: move; user-select: none; touch-action: none; }
header h2 { font-size: 13px; margin: 0; flex: 1; }
.counts { color: var(--muted); font-size: 12px; padding: 6px 12px 0; }
.body { overflow: auto; padding: 4px 8px 8px; }
h3 { font-size: 11px; letter-spacing: .04em; text-transform: uppercase; color: var(--muted); margin: 10px 4px 4px; display: flex; gap: 6px; align-items: center; }
h3 .line { width: 18px; border-top: 2px solid; }
h3.check .line { border-color: var(--amber); border-top-style: dashed; }
h3.needs .line { border-color: var(--red); border-top-style: dotted; }
h3.filled .line { border-color: var(--blue); }
h3.open .line { border-color: var(--violet); border-top-style: dashed; }
.open .reason { color: var(--violet); }
.badge.draft { background: var(--violet-bg); color: var(--violet); }
.draftbtn { align-self: center; background: var(--violet); border: 1px solid var(--violet); color: var(--bg); padding: 5px 10px; font-size: 12px; font-weight: 600; }
ul { list-style: none; margin: 0; padding: 0; }
li { display: flex; align-items: stretch; gap: 4px; margin: 2px 0; }
button { font: inherit; color: inherit; cursor: pointer; border-radius: 6px; }
.row { flex: 1; min-width: 0; text-align: left; background: var(--row); border: 1px solid transparent; padding: 6px 8px; display: grid; grid-template-columns: 1fr auto; gap: 2px 8px; }
.row:hover, .row:focus-visible { border-color: var(--blue); outline: none; }
.label { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.value { grid-column: 1 / -1; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.reason { grid-column: 1 / -1; font-size: 12px; }
.check .reason { color: var(--amber); } .needs .reason { color: var(--red); }
.badge { font-size: 11px; padding: 0 6px; border-radius: 999px; align-self: start; white-space: nowrap; }
.badge.cv { background: var(--blue-bg); color: var(--blue); }
.badge.answer { background: var(--row); color: var(--fg); border: 1px solid var(--line); }
.badge.inferred { background: var(--amber-bg); color: var(--amber); }
.undo { background: none; border: 1px solid var(--line); padding: 0 8px; font-size: 12px; color: var(--muted); }
.undo:hover:not(:disabled), .undo:focus-visible { color: var(--fg); border-color: var(--fg); outline: none; }
.undo:disabled { opacity: .45; cursor: default; }
.icon { background: none; border: none; font-size: 16px; line-height: 1; padding: 2px 6px; color: var(--muted); }
.icon:hover, .icon:focus-visible { color: var(--fg); outline: 2px solid var(--blue); }
footer { display: flex; gap: 8px; align-items: center; padding: 8px 12px; border-top: 1px solid var(--line); }
footer p { margin: 0; flex: 1; color: var(--muted); font-size: 12px; }
footer button { background: var(--row); border: 1px solid var(--line); padding: 4px 10px; }
.empty { color: var(--muted); padding: 8px 4px; }
.remember { margin: 8px 0 4px; padding: 8px; border: 1px solid var(--line); border-radius: 8px; }
.remember h3 { margin: 0 0 4px; }
.remember ul li { display: block; padding: 2px 4px; font-size: 12px; }
.remember .q { color: var(--muted); }
.remember .actions { display: flex; gap: 6px; margin-top: 6px; flex-wrap: wrap; }
.remember .actions button { background: var(--row); border: 1px solid var(--line); padding: 3px 8px; font-size: 12px; }
.remember .actions button.primary { background: var(--blue); border-color: var(--blue); color: var(--bg); }
.note { color: var(--muted); font-size: 12px; margin: 8px 4px 0; }
.step[hidden] { display: none; }
.step { display: flex; gap: 8px; align-items: center; margin: 0; padding: 8px 12px; border-bottom: 1px solid var(--line); background: var(--blue-bg); font-size: 12px; }
.step p { margin: 0; flex: 1; }
.step button { background: var(--blue); border: 1px solid var(--blue); color: var(--bg); padding: 3px 8px; font-size: 12px; white-space: nowrap; }
`;

const KEPT = "Kept your answer from Settings";

const GROUPS: Array<{ status: ReviewStatus; title: string }> = [
  { status: "check", title: "Check these" },
  { status: "needs", title: "Needs you" },
  { status: "open", title: "Open questions" },
  { status: "filled", title: "Filled" },
];

const BADGE: Record<string, string> = { cv: "CV", answer: "Your answer", inferred: "Claude" };

function el<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = doc.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

export function removePanel(doc: Document) {
  doc.getElementById(HOST_ID)?.remove();
}

export function showPanel(doc: Document, items: ReviewItem[], h: PanelHandlers): PanelController {
  removePanel(doc);
  const host = el(doc, "div");
  host.id = HOST_ID;
  const root = host.attachShadow({ mode: shadowMode() });
  const style = el(doc, "style", undefined, CSS);
  const panel = el(doc, "section", "panel");
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", "Application Filler review");

  const header = el(doc, "header");
  header.append(el(doc, "h2", undefined, "Review before you submit"));
  const closeBtn = el(doc, "button", "icon", "×");
  closeBtn.setAttribute("aria-label", "Close review panel");
  closeBtn.addEventListener("click", userOnly(() => host.remove()));
  header.append(closeBtn);

  const counts = el(doc, "p", "counts");
  const stepBar = el(doc, "div", "step");
  stepBar.hidden = true;
  const body = el(doc, "div", "body");
  const list = el(doc, "div");
  // Its own box: answer capture updates it on every focus change, and redrawing the whole list
  // then would swap out a button between mousedown and click (the click would be lost).
  const rememberBox = el(doc, "div");
  body.append(list, rememberBox);
  const state = items.map((it) => ({ ...it }));
  let remember: RememberView = { mode: "never" };
  let rememberNote = "";

  function rememberBlock(): HTMLElement | null {
    if (remember.mode === "always" && remember.kept) return el(doc, "p", "note", KEPT);
    if (remember.mode === "always")
      return el(doc, "p", "note", `Your answers on this form are remembered for next time${remember.saved ? ` (${remember.saved} so far)` : ""}. You can change this in settings.`);
    if (remember.mode !== "ask") return null;
    if (!remember.pending.length) return rememberNote ? el(doc, "p", "note", rememberNote) : null;
    const pending = remember.pending;
    const box = el(doc, "div", "remember");
    box.append(el(doc, "h3", undefined, `Remember for next time? (${pending.length})`));
    const ul = el(doc, "ul");
    for (const a of pending) {
      const li = el(doc, "li");
      li.append(el(doc, "span", "q", `${a.question}: `), doc.createTextNode(a.answer));
      ul.append(li);
    }
    const actions = el(doc, "div", "actions");
    const act = (label: string, cls: string | undefined, fn: () => void) => {
      const b = el(doc, "button", cls, label);
      b.type = "button";
      b.addEventListener("click", userOnly(fn));
      actions.append(b);
    };
    const save = async (always: boolean) => {
      const { saved: n, kept } = (await h.onRemember?.(pending, always)) ?? { saved: 0, kept: false };
      rememberNote = kept ? KEPT : `Remembered ${n} answer${n === 1 ? "" : "s"} from this form. Manage them in settings.`;
      remember = always ? { mode: "always", saved: n, kept } : { mode: "ask", pending: [] };
      renderRemember();
    };
    act("Remember", "primary", () => void save(false));
    act("Always remember", undefined, () => void save(true));
    act("Not now", undefined, () => {
      remember = { mode: "ask", pending: [] };
      renderRemember();
    });
    box.append(ul, actions);
    return box;
  }

  let rememberKey = "";
  function renderRemember() {
    const key = JSON.stringify([remember, rememberNote]);
    if (key === rememberKey) return; // unchanged: leave the DOM alone
    rememberKey = key;
    const r = rememberBlock();
    rememberBox.replaceChildren(...(r ? [r] : []));
  }

  function render() {
    const n = (s: ReviewStatus) => state.filter((i) => i.status === s).length;
    counts.textContent = `${n("filled") + n("check")} filled · ${n("check")} to check · ${n("needs")} need you${n("open") ? ` · ${n("open")} open question${n("open") > 1 ? "s" : ""}` : ""}`;
    list.replaceChildren();
    for (const g of GROUPS) {
      const rows = state.filter((i) => i.status === g.status);
      if (!rows.length) continue;
      const h3 = el(doc, "h3", g.status);
      h3.append(el(doc, "span", "line"), doc.createTextNode(`${g.title} (${rows.length})`));
      const ul = el(doc, "ul", g.status);
      for (const it of rows) ul.append(row(it));
      list.append(h3, ul);
    }
    if (!list.childElementCount) list.append(el(doc, "p", "empty", "Nothing left to review."));
    undoAll.disabled = undoing;
    h.onChange?.();
  }

  /** An undo is running: further clicks on Undo do nothing until it ends. */
  let undoing = false;
  async function busy<T>(job: () => T | Promise<T>, fallback: T): Promise<T> {
    undoing = true;
    render();
    try {
      return await job();
    } catch {
      return fallback;
    } finally {
      undoing = false;
    }
  }

  /** Undo didn't put it back: it stays listed, saying so in its text, with what the page shows now. */
  function failed(it: ReviewItem) {
    const message = undoFailedText(!!it.list);
    const reason = it.reason?.includes(message) ? it.reason : [it.reason, message].filter(Boolean).join(". ");
    const value = h.shownNow?.(it.fieldId);
    Object.assign(it, { undoable: false, undoFailed: true, reason, status: it.status === "filled" ? "check" : it.status }, typeof value === "string" ? { value } : {});
  }

  async function undoItem(fieldId: string) {
    if (undoing || !state.some((s) => s.fieldId === fieldId)) return;
    const ok = await busy(() => h.onUndo(fieldId), false);
    const i = state.findIndex((s) => s.fieldId === fieldId);
    if (i >= 0 && !ok) failed(state[i]);
    else if (i >= 0 && state[i].status === "open") Object.assign(state[i], { inserted: false, value: "", undoable: false });
    else if (i >= 0) state.splice(i, 1);
    render();
  }

  function row(it: ReviewItem) {
    const li = el(doc, "li");
    const b = el(doc, "button", "row");
    b.type = "button";
    b.title = `${it.label}${it.value ? `: ${it.value}` : ""}\nClick to go to this field`;
    b.append(el(doc, "span", "label", it.label));
    if (it.status === "open") {
      if (it.inserted) b.append(el(doc, "span", "badge draft", "Draft: edit me"));
    } else if (it.origin && it.status !== "needs") b.append(el(doc, "span", `badge ${it.origin}`, BADGE[it.origin]));
    if (it.value) b.append(el(doc, "span", "value", it.value));
    if (it.reason) b.append(el(doc, "span", "reason", it.reason));
    b.addEventListener("click", userOnly(() => h.onFocus(it.fieldId)));
    li.append(b);
    if (it.status === "open" && !it.inserted) {
      const d = el(doc, "button", "draftbtn", "Draft");
      d.type = "button";
      d.setAttribute("aria-label", `Draft an answer to ${it.label}`);
      d.title = "Write a first draft from your CV and this job posting. You review it before it goes in.";
      d.addEventListener("click", userOnly(() => h.onDraft?.(it.fieldId)));
      li.append(d);
    } else if (it.status !== "needs") {
      const u = el(doc, "button", "undo", "Undo");
      u.type = "button";
      u.disabled = !it.undoable || undoing;
      u.setAttribute("aria-label", it.undoable ? `Undo ${it.label}` : `${it.label}: ${undoFailedText(!!it.list)}`);
      u.title = it.undoable ? "Put back what was there before" : undoFailedText(!!it.list);
      u.addEventListener("click", userOnly(() => undoItem(it.fieldId)));
      li.append(u);
    }
    return li;
  }

  const footer = el(doc, "footer");
  footer.append(el(doc, "p", undefined, "Nothing is submitted for you."));
  const undoAll = el(doc, "button", undefined, "Undo all");
  undoAll.type = "button";
  undoAll.addEventListener(
    "click",
    userOnly(async () => {
      if (undoing) return;
      // Undo failed outright: it answers for what the Fill wrote, never for a field it didn't fill.
      const wrote = state.filter((it) => it.written || it.inserted).map((it) => it.fieldId);
      const left = new Set(await busy(() => h.onUndoAll(), wrote));
      for (let i = state.length - 1; i >= 0; i--) {
        const it = state[i];
        // What undo answers for and didn't put back stays and says so; a field it never wrote keeps its own row.
        if (left.has(it.fieldId)) failed(it);
        else if (it.status === "open") Object.assign(it, { inserted: false, value: "", undoable: false });
        else if (it.written || it.undoable) state.splice(i, 1); // put back
      }
      render();
    }),
  );
  footer.append(undoAll);

  panel.append(header, stepBar, counts, body, footer);
  root.append(style, panel);
  panel.addEventListener("keydown", (e) => {
    if (e.key === "Escape") host.remove();
  });

  // Drag by the header.
  header.addEventListener("pointerdown", (e) => {
    if ((e.target as HTMLElement).closest("button")) return;
    const r = panel.getBoundingClientRect();
    const dx = e.clientX - r.left;
    const dy = e.clientY - r.top;
    const move = (m: PointerEvent) => {
      panel.style.left = `${Math.max(0, Math.min(m.clientX - dx, innerWidth - r.width))}px`;
      panel.style.top = `${Math.max(0, Math.min(m.clientY - dy, innerHeight - 40))}px`;
      panel.style.right = "auto";
      panel.style.bottom = "auto";
    };
    const up = () => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
  });

  render();
  (doc.body ?? doc.documentElement).append(host);
  return {
    setRemember(view: RememberView) {
      remember = view;
      renderRemember();
    },
    getItem: (fieldId: string) => state.find((i) => i.fieldId === fieldId),
    updateItem(fieldId: string, patch: Partial<ReviewItem>) {
      const it = state.find((i) => i.fieldId === fieldId);
      if (it) Object.assign(it, patch);
      render();
    },
    undo: undoItem,
    setStep(view: StepView | null) {
      stepBar.replaceChildren();
      stepBar.hidden = !view;
      if (!view) return;
      stepBar.append(el(doc, "p", undefined, view.text));
      if (view.action) {
        const b = el(doc, "button", undefined, view.action.label);
        b.type = "button";
        b.addEventListener("click", userOnly(view.action.run));
        stepBar.append(b);
      }
    },
  };
}
