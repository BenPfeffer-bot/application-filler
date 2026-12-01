// Expectation resolution + comparators. Owned by the benchmark; must not import from src/.
import type { Truth } from "./truth.ts";

export type Expect =
  | string // dotted path into Truth, or "@blank"
  | { lit: string | boolean | number }
  | { tpl: string }
  | { map: string; to: Record<string, string> }
  | { bucket: string; ranges: Array<[number, number, string]> }
  | { langs: true }
  /** Years with a skill: months of the persona's roles that name it, overlaps merged, rounded down. Optional ranges map the number to an option label. */
  | { skillYears: string; ranges?: Array<[number, number, string]> };

export type Cmp =
  | "text"
  | "contains"
  | "url"
  | "phone"
  | "option"
  | "optcontains"
  | "date"
  /** Month part of a split date field ("04" or "4" for 2021-04). */
  | "month"
  /** Year part of a split date field. */
  | "year"
  | "number"
  /** Exactly this whole number (no tolerance: rounding up is a miss). */
  | "int"
  | "digits"
  | "tokens"
  | "file"
  | "checked"
  | "set"
  | "blank";

export interface FieldSpec {
  sel: string;
  /** For custom widgets: element whose displayed text (or input value) is the current choice. */
  read?: string;
  frame?: string;
  expect?: Expect;
  cmp?: Cmp;
  anyOf?: Array<{ expect: Expect; cmp: Cmp }>;
  note?: string;
  /** Oracle only: typeahead results to click after typing the value (the box keeps only a picked result). */
  pick?: string;
  /** Oracle only: button that adds the block this field lives in (clicked until the field exists). */
  add?: string;
}

export interface FormSpec {
  page: string;
  cvs: string[];
  fields: FieldSpec[];
}

export type Actual =
  | { kind: "missing" }
  | { kind: "text"; value: string }
  | { kind: "select" | "radio"; value: string; text: string }
  | { kind: "group"; values: Array<[string, string]>; options: string[] }
  | { kind: "checkbox"; checked: boolean }
  | { kind: "file"; files: string[] };

export const BLANK = Symbol("blank");
export type Resolved = string | boolean | number | string[] | typeof BLANK;

function getPath(obj: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((o, k) => (o == null ? o : (o as Record<string, unknown>)[k]), obj);
}

export function resolve(e: Expect, t: Truth): Resolved {
  if (e === "@blank") return BLANK;
  if (typeof e === "string") {
    const v = getPath(t, e);
    if (v === null || v === undefined || v === "") return BLANK;
    return v as Resolved;
  }
  if ("lit" in e) return e.lit;
  if ("tpl" in e) return e.tpl.replace(/\{([\w.]+)\}/g, (_, p) => String(getPath(t, p) ?? ""));
  if ("map" in e) {
    const v = String(getPath(t, e.map) ?? "");
    return e.to[v] ?? BLANK;
  }
  if ("bucket" in e) {
    const n = Number(getPath(t, e.bucket));
    const hit = e.ranges.find(([lo, hi]) => n >= lo && n <= hi);
    return hit ? hit[2] : BLANK;
  }
  if ("langs" in e) return t.languages.map((l) => l.language);
  if ("skillYears" in e) {
    const n = truthSkillYears(t, e.skillYears);
    if (!e.ranges) return n;
    return e.ranges.find(([lo, hi]) => n >= lo && n <= hi)?.[2] ?? BLANK;
  }
  return BLANK;
}

// Ground truth for per-skill years, written independently of src/: same definition, own code.
const SKILL_ALIASES: Record<string, string[]> = { go: ["Go", "Golang"], golang: ["Go", "Golang"], postgresql: ["PostgreSQL", "Postgres"] };
export function truthSkillYears(t: Truth, skill: string, today = new Date()): number {
  const names = SKILL_ALIASES[skill.toLowerCase()] ?? [skill];
  const named = (text: string) =>
    names.some((n) => {
      const esc = n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return new RegExp(`(^|[^A-Za-z0-9+#.])${esc}($|[^A-Za-z0-9+#])`, n.length <= 2 ? "" : "i").test(text);
    });
  const ym = (d: string) => Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7)) - 1;
  const now = today.getFullYear() * 12 + today.getMonth();
  const months = new Set<number>();
  for (const e of t.experience) {
    if (!named(`${e.title}\n${e.description}`)) continue;
    const end = e.end ? ym(e.end) : now;
    for (let m = ym(e.start); m < end; m++) months.add(m); // end month not counted
  }
  return Math.floor(months.size / 12);
}

export function norm(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9+]+/g, " ")
    .trim();
}

const digits = (s: string) => s.replace(/\D/g, "");
const canonUrl = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/\/+$/, "");

function textOf(a: Actual): string {
  switch (a.kind) {
    case "text":
      return a.value;
    case "select":
    case "radio":
      return a.text || a.value;
    case "group":
      return a.values.map((v) => v[1]).join(", ");
    case "checkbox":
      return String(a.checked);
    case "file":
      return a.files.join(", ");
    default:
      return "";
  }
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
export function parseYm(s: string): string | null {
  const t = s.trim().toLowerCase();
  let m = /^(\d{4})-(\d{1,2})/.exec(t);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}`;
  m = /^(\d{1,2})[/.-](\d{4})$/.exec(t);
  if (m) return `${m[2]}-${m[1].padStart(2, "0")}`;
  m = /^(\d{1,2})[/.-]\d{1,2}[/.-](\d{4})$/.exec(t); // MM/DD/YYYY
  if (m) return `${m[2]}-${m[1].padStart(2, "0")}`;
  m = /^([a-z]{3})[a-z]*\.?\s+(\d{4})$/.exec(t);
  if (m && MONTHS.includes(m[1])) return `${m[2]}-${String(MONTHS.indexOf(m[1]) + 1).padStart(2, "0")}`;
  return null;
}

function wordContains(hay: string, needle: string): boolean {
  return (" " + hay + " ").includes(" " + needle + " ");
}

export function sameActual(a: Actual, b: Actual): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Does the actual value satisfy the expectation? `initial` is the value before filling. */
export function compare(cmp: Cmp, expected: Resolved, actual: Actual, initial: Actual): boolean {
  // Blank expected: unchanged. A repeating block that never existed and still doesn't counts too.
  if (expected === BLANK || cmp === "blank") return sameActual(actual, initial);
  if (actual.kind === "missing") return false;
  const exp = Array.isArray(expected) ? expected.join(", ") : String(expected);
  const got = textOf(actual);
  switch (cmp) {
    case "text":
      return norm(got) !== "" && norm(got) === norm(exp);
    case "contains":
      return norm(got) !== "" && norm(got).includes(norm(exp));
    case "url":
      return canonUrl(got) !== "" && canonUrl(got) === canonUrl(exp);
    case "phone":
      return digits(got).length >= 9 && digits(got).slice(-9) === digits(exp).slice(-9);
    case "option": {
      if (actual.kind !== "select" && actual.kind !== "radio") return false;
      const e = norm(exp);
      return [actual.text, actual.value].some((c) => {
        const n = norm(c);
        return n !== "" && (n === e || (e.length >= 4 && wordContains(n, e)));
      });
    }
    case "optcontains":
      return actual.kind === "select" && actual.value !== "" && actual.text.includes(exp);
    case "date":
      return parseYm(got) !== null && parseYm(got) === parseYm(exp);
    case "month":
      return /^\d{1,2}$/.test(got.trim()) && Number(got) === Number(exp.slice(5, 7));
    case "year":
      return /^\d{4}$/.test(got.trim()) && got.trim() === exp.slice(0, 4);
    case "number": {
      const n = parseFloat(got.replace(/[^\d.]/g, ""));
      return Number.isFinite(n) && Math.abs(n - Number(exp)) <= 1;
    }
    case "int":
      return /^\s*\d+(\.0+)?\s*(years?|yrs)?\s*$/i.test(got) && parseFloat(got) === Number(exp);
    case "digits":
      return digits(got) !== "" && digits(got) === digits(exp);
    case "tokens": {
      const words = norm(exp).split(" ").filter((w) => w.length > 3);
      const have = new Set(norm(got).split(" "));
      return words.length > 0 && words.filter((w) => have.has(w)).length / words.length >= 0.6;
    }
    case "file":
      return actual.kind === "file" && actual.files.length > 0;
    case "checked":
      return actual.kind === "checkbox" && actual.checked === Boolean(expected);
    case "set": {
      if (actual.kind !== "group") return false;
      const offered = new Set(actual.options.map(norm));
      const want = new Set((Array.isArray(expected) ? expected : [exp]).map(norm).filter((w) => offered.has(w)));
      const got2 = new Set(actual.values.map((v) => norm(v[1])));
      return want.size > 0 && got2.size === want.size && [...want].every((w) => got2.has(w));
    }
  }
  return false;
}

