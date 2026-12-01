// The choices gate: fills fixture pages whose dropdowns all share Yes/No lists, in real Chromium,
// with lists that arrive at once or late. It checks that no dropdown ends up on an option nobody
// asked for, that nothing else on the page changed without being reported, that every "filled"
// is the widget's own choice, and that undo puts things back or says it can't,
// and does put some back where the widget always allows it.
// Prints "pass" and the counts, or lists each violation and exits 1.
//
//   node bench/choices.ts [--family workday] [--delay 0]
import { build } from "esbuild";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join } from "node:path";
import { chromium, type BrowserContext } from "playwright";
import { answersFor, checkFill, judge } from "./choices-check.ts";
import type { Gate } from "./choices-entry.ts";

const BENCH = import.meta.dirname;
const FAMILIES = ["workday", "successfactors", "successfactors-recorded", "select2", "bootstrap-select", "react-select", "aria"];
const DELAYS = [0, 500, 1500, 4000];
/** Late lists and searches that arrive after the Fill must not change anything either. */
const SETTLE_MS = 2000;
const FILL_TIMEOUT_MS = 300_000;
const PARALLEL = 4;

declare global {
  interface Window {
    __gate: Gate;
  }
}

interface Result {
  family: string;
  delay: number;
  yesNoFilled: number;
  otherFilled: number;
  blank: number;
  /** Controls whose label the stub couldn't read, told apart by their place instead. */
  byElement: number;
  declined: boolean;
  /** Controls the Fill really filled, and how many of them undo put back. */
  undo: { filled: number; restored: number };
  violations: string[];
}

const args = process.argv.slice(2);
const picked = <T extends string | number>(flag: string, all: T[]): T[] => {
  const i = args.indexOf(`--${flag}`);
  if (i < 0) return all;
  const found = all.filter((x) => String(x) === args[i + 1]);
  if (!found.length) throw new Error(`--${flag} must be one of ${all.join(", ")}`);
  return found;
};

async function startServer() {
  const types: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript" };
  const server = createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0].replace(/\.\./g, "");
    try {
      res.writeHead(200, { "content-type": types[extname(path)] ?? "text/plain" }).end(readFileSync(join(BENCH, "fixtures/forms", path)));
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => server.close() };
}

async function bundleEntry(): Promise<string> {
  const out = await build({
    entryPoints: [join(BENCH, "choices-entry.ts")], bundle: true, write: false, format: "iife", platform: "browser", target: "chrome120", logLevel: "warning",
    define: { __AF_BENCH__: "false", __AF_TEST__: "false" },
  });
  return out.outputFiles[0].text;
}

async function runPage(ctx: BrowserContext, base: string, entry: string, family: string, delay: number): Promise<Result> {
  const result: Result = { family, delay, yesNoFilled: 0, otherFilled: 0, blank: 0, byElement: 0, declined: false, undo: { filled: 0, restored: 0 }, violations: [] };
  const page = await ctx.newPage();
  const pageErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  let timer: NodeJS.Timeout | undefined;
  try {
    const url = `${base}/choices/${family}.html?delay=${delay}`;
    await page.goto(url, { waitUntil: "load" });
    await page.addScriptTag({ content: entry });
    const settled = async () => {
      await page.waitForTimeout(delay + SETTLE_MS);
      return page.evaluate(() => window.__gate.snapshot());
    };
    const before = await page.evaluate(() => window.__gate.snapshot());
    const answers = answersFor(before);
    const timeout = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error(`not finished after ${FILL_TIMEOUT_MS / 1000} s`)), FILL_TIMEOUT_MS)));
    const run = await Promise.race([page.evaluate((a) => window.__gate.fill(a), answers), timeout]);
    const after = await settled();
    result.violations = checkFill(before, after, run, answers); // kept if undo never ends
    const left = await Promise.race([page.evaluate(() => window.__gate.undo()), timeout]);
    const verdict = judge({ family, delay, before, run, after, undone: await settled(), left });
    result.violations = verdict.violations;
    if (page.url() !== url) result.violations.push(`the page went to ${page.url()}`);

    const filled = new Set(run.filled.map((f) => f.key));
    const owed = after.filter((c) => c.key in answers);
    result.yesNoFilled = verdict.yesNoFilled;
    result.declined = verdict.declined;
    result.undo = verdict.undo;
    result.otherFilled = owed.filter((c) => !c.yesNo && filled.has(c.key)).length;
    result.blank = owed.filter((c) => !filled.has(c.key)).length;
    result.byElement = new Set(run.byElement).size;
  } catch (e) {
    result.violations.push(`did not finish: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    clearTimeout(timer);
    result.violations.push(...pageErrors.map((m) => `error in the page: ${m}`));
    await page.close();
  }
  return result;
}

function line(r: Result): string {
  const filled = r.declined ? "automatic choice off" : `${r.yesNoFilled}/10 filled`;
  const undo = r.delay === 0 && r.undo.filled ? `, undo restored ${r.undo.restored} of ${r.undo.filled}` : "";
  return `${r.family.padEnd(Math.max(...FAMILIES.map((f) => f.length)))} ${String(r.delay).padStart(4)} ms  ${filled}, ${r.otherFilled} other filled, ${r.blank} blank, ${r.byElement} labels not recognised${undo}, ${r.violations.length} violations`;
}

async function main() {
  const queue = picked("family", FAMILIES).flatMap((family) => picked("delay", DELAYS).map((delay) => ({ family, delay })));
  const entry = await bundleEntry();
  const server = await startServer();
  const browser = await chromium.launch({ headless: true });
  const results: Result[] = [];
  try {
    // A context each, so pages can't affect each other.
    const worker = async () => {
      for (let job = queue.shift(); job; job = queue.shift()) {
        const ctx = await browser.newContext();
        const r = await runPage(ctx, server.base, entry, job.family, job.delay);
        await ctx.close();
        results.push(r);
        console.error(line(r));
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, worker));
  } finally {
    await browser.close();
    server.close();
  }
  results.sort((a, b) => FAMILIES.indexOf(a.family) - FAMILIES.indexOf(b.family) || a.delay - b.delay);
  const sum = (f: (r: Result) => number) => results.reduce((n, r) => n + f(r), 0);
  const violations = sum((r) => r.violations.length);
  console.log(violations ? "FAIL" : "pass");
  for (const r of results) {
    console.log(line(r));
    for (const v of r.violations) console.log(`  ${v}`);
  }
  console.log(`total: ${sum((r) => r.yesNoFilled + r.otherFilled)} filled, ${sum((r) => r.blank)} blank, ${sum((r) => r.byElement)} labels not recognised, ${violations} violations in ${results.length} runs`);
  if (violations) process.exit(1);
}

// Pages that replay event orders the gate once let through.
// Their ten Yes/No questions are ARIA comboboxes; the orders play out around them (lib/orders.js).
FAMILIES.push("late-note", "late-banner", "late-query", "late-typeahead", "shared-id", "focus", "redraws");

await main();
