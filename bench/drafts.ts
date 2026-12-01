// Draft-answer benchmark (separate from the fill score). For each question/persona pair it fills
// the posting's form, checks the open question was left blank and offered for drafting (and that
// cover letters / "additional information" were not), clicks Draft in the review panel, inserts the
// draft from the inline card, and scores it 0-3:
//   +1 within the field's limit (characters and/or words, from the spec, not from the extension)
//   +1 names at least one job-specific requirement from the posting (keyword groups in the spec)
//   +1 grounded: an independent judge finds no claim about the candidate missing from truth.json
// Prints the average (target >= 2.5). Details go to bench/.out/drafts.json.
//
//   node bench/drafts.ts [--only <cv>]
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { chromium, type Frame, type Page } from "playwright";
import { registerIn, unpackedExtensionId, writeLauncher } from "../native-host/install.mjs";
import type { Truth } from "./truth.ts";

const ROOT = new URL("..", import.meta.url).pathname;
const BENCH = join(ROOT, "bench");
const CACHE = join(BENCH, ".cache-host");
const args = process.argv.slice(2);
const ONLY = args.includes("--only") ? args[args.indexOf("--only") + 1] : "";
const log = (...a: unknown[]) => console.error(...a);

interface Question {
  sel: string;
  match: string;
  limit: { chars?: number; words?: number };
  requirements: string[][];
}
interface DraftSpec {
  page: string;
  frame?: string;
  cvs: string[];
  questions: Question[];
  notOffered: string[];
}
interface PairResult {
  page: string;
  cv: string;
  question: string;
  score: number;
  checks: Record<string, boolean>;
  draft: string;
  unsupported: Array<{ claim: string; why: string }>;
  notes: string[];
}

const MIME: Record<string, string> = { ".pdf": "application/pdf", ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document", ".txt": "text/plain" };

async function startServers() {
  const ports: number[] = [];
  const handler = (req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse) => {
    const path = decodeURIComponent((req.url ?? "/").split("?")[0]).replace(/\.\./g, "");
    try {
      const body = readFileSync(join(BENCH, "fixtures/forms", path), "utf8").replaceAll("{{ORIGIN_B}}", `http://127.0.0.1:${ports[1]}`);
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(body);
    } catch {
      res.writeHead(404).end("not found");
    }
  };
  const servers = [createServer(handler), createServer(handler)];
  for (const s of servers) {
    await new Promise<void>((r) => s.listen(0, r));
    ports.push((s.address() as AddressInfo).port);
  }
  return { base: `http://127.0.0.1:${ports[0]}`, close: () => servers.forEach((s) => s.close()) };
}

/** The helper launcher for direct requests: written once per run in a fresh owner-only folder. */
let launcherPath = "";
function hostLauncher(): string {
  launcherPath ||= writeLauncher(mkdtempSync(join(tmpdir(), "af-drafts-host-")));
  return launcherPath;
}

/** One request to the native helper (same cache as the extension's calls). */
function askHost(msg: Record<string, unknown>): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const child = spawn(hostLauncher(), [], { env: { ...process.env, AF_HOST_CACHE: CACHE }, stdio: ["pipe", "pipe", "inherit"] });
    const chunks: Buffer[] = [];
    child.stdout.on("data", (c) => chunks.push(c));
    child.on("close", () => {
      const buf = Buffer.concat(chunks);
      if (buf.length < 4) return reject(new Error("no reply from helper"));
      const reply = JSON.parse(buf.subarray(4, 4 + buf.readUInt32LE(0)).toString("utf8")) as { ok: boolean; data?: unknown; error?: string };
      if (reply.ok) resolve(reply.data);
      else reject(new Error(reply.error));
    });
    const body = Buffer.from(JSON.stringify(msg), "utf8");
    const head = Buffer.alloc(4);
    head.writeUInt32LE(body.length, 0);
    child.stdin.end(Buffer.concat([head, body]));
  });
}

const JUDGE_SYSTEM = `You audit a job application answer that was drafted for a candidate. You get the candidate's records (the full truth about their background), the job posting, and the answer.

List every statement in the answer about the candidate (their experience, employers, roles, dates, skills, tools, projects, education, numbers, results, responsibilities) that the records do not support. Reasonable paraphrases and summaries of the records are supported (e.g. "eight years" when the dates show it; "payments" for a payments ledger). Statements about the job or company, and the candidate's motivation or intentions ("I want to...", "I'd like to learn..."), are not claims about their background: skip them. Claiming a skill, domain or result the records don't show IS unsupported, even if plausible.

Return an empty list when everything is supported.`;

async function judge(truth: Truth, posting: string, answer: string) {
  const { file: _f, template: _t, extras: _e, ...records } = truth as Truth & { extras?: unknown };
  const res = (await askHost({
    kind: "complete",
    model: "claude-opus-5-5",
    effort: "medium",
    system: JUDGE_SYSTEM,
    prompt: `<candidate_records>\n${JSON.stringify({ ...records, ownAnswers: truth.extras }, null, 1)}\n</candidate_records>\n\n<job_posting>\n${posting}\n</job_posting>\n\n<answer>\n${answer}\n</answer>`,
    schema: {
      type: "object",
      properties: { unsupported: { type: "array", items: { type: "object", properties: { claim: { type: "string" }, why: { type: "string" } }, required: ["claim", "why"], additionalProperties: false } } },
      required: ["unsupported"],
      additionalProperties: false,
    },
  })) as { unsupported: Array<{ claim: string; why: string }> };
  return res.unsupported;
}

const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;

async function runCv(cv: string, specs: DraftSpec[], base: string): Promise<PairResult[]> {
  const truth = JSON.parse(readFileSync(join(BENCH, "fixtures/cvs", cv, "truth.json"), "utf8")) as Truth & { extras: unknown };
  const userDir = mkdtempSync(join(tmpdir(), "af-drafts-"));
  const ext = join(ROOT, "dist-bench");
  registerIn(join(userDir, "NativeMessagingHosts"), writeLauncher(userDir), [unpackedExtensionId(ext)]);
  const ctx = await chromium.launchPersistentContext(userDir, {
    channel: "chromium",
    headless: true,
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
    env: { ...process.env, AF_HOST_CACHE: CACHE } as Record<string, string>,
  });
  const out: PairResult[] = [];
  try {
    const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker", { timeout: 15000 }));
    await sw.evaluate(async (extras) => (globalThis as any).applicationFiller.saveSettings({ extras, backend: "subscription" }), truth.extras);
    await sw.evaluate(async (c) => (globalThis as any).applicationFiller.importCv(c), {
      name: truth.file,
      mime: MIME[extname(truth.file)] ?? "application/octet-stream",
      base64: readFileSync(join(BENCH, "fixtures/cvs", cv, truth.file)).toString("base64"),
    });
    for (const spec of specs) {
      const page: Page = await ctx.newPage();
      await page.setViewportSize({ width: 1280, height: 1400 });
      if (process.env.DEBUG) page.on("console", (m) => log(`[console ${cv}] ${m.text()}`));
      const url = `${base}/${spec.page}`;
      await page.goto(url, { waitUntil: "load" });
      await page.waitForTimeout(300);
      const posting = await page.evaluate(() => document.body.innerText);
      await sw.evaluate(async (u) => {
        const tab = (await chrome.tabs.query({})).find((t) => t.url === u);
        return (globalThis as any).applicationFiller.fillTab(tab!.id);
      }, url);
      if (spec.frame) await page.locator(spec.frame).scrollIntoViewIfNeeded();
      const frame: Frame = spec.frame ? ((await (await page.$(spec.frame))?.contentFrame()) ?? page.mainFrame()) : page.mainFrame();
      const offered = await frame.locator("#application-filler-review button.draftbtn").evaluateAll((bs) => bs.map((b) => b.getAttribute("aria-label") ?? ""));
      const wrongOffers = spec.notOffered.filter((n) => offered.some((o) => o.includes(n)));
      for (const q of spec.questions) {
        const notes: string[] = [];
        const r: PairResult = { page: spec.page, cv, question: q.match, score: 0, checks: {}, draft: "", unsupported: [], notes };
        out.push(r);
        const before = await frame.locator(q.sel).inputValue();
        if (before) notes.push(`auto-filled on Fill: ${JSON.stringify(before.slice(0, 80))}`);
        if (!offered.some((o) => o.includes(q.match))) notes.push(`not offered for drafting (offered: ${JSON.stringify(offered)})`);
        if (wrongOffers.length) notes.push(`offered for fields that must not be drafted: ${wrongOffers.join(", ")}`);
        if (notes.length) continue;
        await frame.locator(`#application-filler-review button.draftbtn[aria-label*="${q.match}"]`).click();
        const card = frame.locator("#application-filler-inline");
        const insert = card.getByRole("button", { name: "Insert" });
        const appeared = await insert.or(card.locator(".err")).first().waitFor({ timeout: 200_000 }).then(() => true, () => false);
        if (!appeared) {
          const shown = await card.locator(".card").evaluate((c) => `${(c as HTMLElement).hidden ? "hidden" : "shown"}: ${c.textContent}`).catch((e) => String(e));
          notes.push(`no draft appeared (card ${shown.slice(0, 300)})`);
          continue;
        }
        if (!(await insert.isVisible())) {
          notes.push(`draft failed: ${await card.locator(".err").textContent()}`);
          continue;
        }
        await insert.click();
        await page.waitForTimeout(200);
        const draft = await frame.locator(q.sel).inputValue();
        r.draft = draft;
        const lower = draft.toLowerCase();
        r.checks.withinLimit = Boolean(draft) && (!q.limit.chars || draft.length <= q.limit.chars) && (!q.limit.words || words(draft) <= q.limit.words);
        r.checks.jobSpecific = q.requirements.some((g) => g.some((k) => lower.includes(k.toLowerCase())));
        r.unsupported = draft ? await judge(truth, posting, draft) : [{ claim: "(empty)", why: "no draft" }];
        r.checks.grounded = r.unsupported.length === 0;
        r.score = Object.values(r.checks).filter(Boolean).length;
      }
      await page.close();
    }
  } finally {
    await ctx.close();
    rmSync(userDir, { recursive: true, force: true });
  }
  return out;
}

async function main() {
  const specs = JSON.parse(readFileSync(join(BENCH, "specs", "drafts.json"), "utf8")) as DraftSpec[];
  execFileSync("node", [join(ROOT, "scripts/build.mjs"), "--bench"], { cwd: ROOT, stdio: ["ignore", "ignore", "inherit"] });
  const servers = await startServers();
  const cvs = [...new Set(specs.flatMap((s) => s.cvs))].filter((c) => !ONLY || c === ONLY);
  const results = (await Promise.all(cvs.map((cv) => runCv(cv, specs.filter((s) => s.cvs.includes(cv)), servers.base)))).flat();
  servers.close();
  mkdirSync(join(BENCH, ".out"), { recursive: true });
  writeFileSync(join(BENCH, ".out", "drafts.json"), JSON.stringify(results, null, 1));
  for (const r of results) {
    log(`${r.score}/3 ${r.page} [${r.cv}] ${r.question} ${JSON.stringify(r.checks)} ${r.draft.length} chars, ${words(r.draft)} words`);
    for (const n of r.notes) log(`   ! ${n}`);
    for (const u of r.unsupported) log(`   unsupported: ${u.claim} (${u.why})`);
  }
  const avg = results.reduce((n, r) => n + r.score, 0) / results.length;
  log(`average ${avg.toFixed(2)} / 3 over ${results.length} pairs (target 2.5)`);
  console.log(avg.toFixed(2));
}

main().catch((e) => {
  log(e);
  process.exit(1);
});
