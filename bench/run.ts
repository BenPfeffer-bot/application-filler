// Benchmark: loads the built extension into Chromium, imports each synthetic CV, fills each
// fixture form, and prints ONE number to stdout: % of scored fields filled correctly.
//
//   node bench/run.ts --set train|holdout|all [--mode ext|oracle|noop] [--only <page substring>]
//
// mode=oracle fills fields from the expectations themselves (scorer sanity check: must print 100).
// mode=noop fills nothing (prints the share of fields that are expected to stay blank).
// Details go to bench/.out/report.json; a short failure summary goes to stderr.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { chromium, type BrowserContext, type Frame, type Page, type Worker } from "playwright";
import { registerIn, unpackedExtensionId, writeLauncher } from "../native-host/install.mjs";
import { startProxy } from "./proxy.ts";
import { BLANK, compare, norm, resolve, type Actual, type Cmp, type Expect, type FieldSpec, type FormSpec } from "./score.ts";
import type { Truth } from "./truth.ts";

const ROOT = new URL("..", import.meta.url).pathname;
const BENCH = join(ROOT, "bench");
const args = process.argv.slice(2);
const arg = (k: string, d: string) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const SET = arg("--set", "train");
const MODE = arg("--mode", "ext") as "ext" | "oracle" | "noop";
const ONLY = arg("--only", "");
// "subscription": Claude Code login via the native helper (default); "api": API key via the caching proxy.
const BACKEND = arg("--backend", "subscription") as "subscription" | "api";
// After scoring, click "Undo all" in every frame and check fields are back to their pre-fill state.
const CHECK_UNDO = args.includes("--check-undo");
const undoProblems: string[] = [];
const log = (...a: unknown[]) => console.error(...a);

function loadSpecs(): Array<FormSpec & { set: string }> {
  const sets = SET === "all" ? ["train", "holdout"] : [SET];
  return sets.flatMap((s) =>
    (JSON.parse(readFileSync(join(BENCH, "specs", `${s}.json`), "utf8")) as FormSpec[])
      .filter((f) => !ONLY || f.page.includes(ONLY))
      .map((f) => ({ ...f, set: s })),
  );
}

function loadTruth(id: string): Truth {
  return JSON.parse(readFileSync(join(BENCH, "fixtures/cvs", id, "truth.json"), "utf8")) as Truth;
}

const MIME: Record<string, string> = {
  ".pdf": "application/pdf",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".txt": "text/plain",
};

/** Serves fixture forms; {{ORIGIN_B}} = same site/other port, {{THIRD_PARTY}} = a different site (localhost). */
async function startFixtureServers() {
  const ports: number[] = [];
  const handler = (req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse) => {
    const path = decodeURIComponent((req.url ?? "/").split("?")[0]);
    try {
      let body = readFileSync(join(BENCH, "fixtures/forms", path.replace(/\.\./g, "")), "utf8");
      body = body.replaceAll("{{ORIGIN_B}}", `http://127.0.0.1:${ports[1]}`).replaceAll("{{THIRD_PARTY}}", `http://localhost:${ports[0]}`);
      const types: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript" };
      res.writeHead(200, { "content-type": types[extname(path)] ?? "text/plain" });
      res.end(body);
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

async function frameFor(page: Page, sel?: string): Promise<Frame | null> {
  if (!sel) return page.mainFrame();
  const handle = await page.$(sel);
  return (await handle?.contentFrame()) ?? null;
}

async function readField(page: Page, f: FieldSpec): Promise<Actual> {
  const frame = await frameFor(page, f.frame);
  if (!frame) return { kind: "missing" };
  if (f.read)
    return frame.evaluate((sel: string) => {
      const el = document.querySelector(sel);
      if (!el) return { kind: "missing" } as const;
      const text = el instanceof HTMLInputElement ? el.value : (el.textContent ?? "");
      return { kind: "select", value: "", text: text.trim() } as const;
    }, f.read) as Promise<Actual>;
  return frame.evaluate((sel: string) => {
    const els = Array.from(document.querySelectorAll(sel)) as HTMLInputElement[];
    if (!els.length) return { kind: "missing" } as const;
    const labelOf = (e: HTMLElement) =>
      (e.closest("label")?.textContent ?? (e.id ? document.querySelector(`label[for="${e.id}"]`)?.textContent : "") ?? "").trim();
    const el = els[0] as unknown as HTMLElement;
    if (el instanceof HTMLSelectElement) {
      const o = el.options[el.selectedIndex];
      return { kind: "select", value: o?.value ?? "", text: (o?.textContent ?? "").trim() } as const;
    }
    if (el instanceof HTMLInputElement && el.type === "radio") {
      const c = els.find((e) => e.checked);
      return { kind: "radio", value: c?.value ?? "", text: c ? labelOf(c) : "" } as const;
    }
    if (el instanceof HTMLInputElement && el.type === "checkbox") {
      if (els.length > 1)
        return {
          kind: "group",
          values: els.filter((e) => e.checked).map((e) => [e.value, labelOf(e)] as [string, string]),
          options: els.map((e) => labelOf(e)),
        } as const;
      return { kind: "checkbox", checked: el.checked } as const;
    }
    if (el instanceof HTMLInputElement && el.type === "file") return { kind: "file", files: Array.from(el.files ?? []).map((f) => f.name) } as const;
    return { kind: "text", value: (el as HTMLInputElement).value } as const;
  }, f.sel) as Promise<Actual>;
}

function variants(f: FieldSpec): Array<{ expect: Expect; cmp: Cmp }> {
  return f.anyOf ?? [{ expect: f.expect!, cmp: f.cmp! }];
}

/** Oracle: fill a field directly from its expectation, to prove the scorer can reach 100. */
async function oracleFill(page: Page, f: FieldSpec, truth: Truth, cvPath: string) {
  const { expect, cmp } = variants(f)[0];
  const v = resolve(expect, truth);
  if (v === BLANK || cmp === "blank") return;
  const frame = await frameFor(page, f.frame);
  if (!frame) return;
  for (let i = 0; f.add && i < 6 && !(await frame.locator(f.sel).count()); i++) {
    await frame.locator(f.add).click();
    await page.waitForTimeout(300);
  }
  const loc = frame.locator(f.sel);
  const first = loc.first();
  if (f.read && (await loc.count()) > 1 && (await first.evaluate((e) => e.tagName === "BUTTON"))) {
    // Button group (Ashby Yes/No): click the button that says the answer.
    const labels = await loc.allTextContents();
    const j = labels.findIndex((l) => norm(l) === norm(String(v)));
    if (j >= 0) await loc.nth(j).click();
    return;
  }
  if (f.pick) {
    await first.click();
    await first.pressSequentially(String(v), { delay: 10 });
    const results = frame.locator(f.pick);
    await results.first().waitFor({ timeout: 3000 });
    await results.first().click();
    return;
  }
  if (f.read) {
    // Custom widget: open it, type when it is a text box, then click the matching option.
    const wanted = norm(Array.isArray(v) ? v[0] : String(v));
    await first.click();
    if (await first.evaluate((e) => e instanceof HTMLInputElement)) await first.pressSequentially(String(v), { delay: 10 });
    const options = frame.locator('[role="option"]:visible');
    // Workday prompts search only on Enter; press it only when typing showed nothing.
    if (!(await options.first().waitFor({ timeout: 600 }).then(() => true, () => false)) && (await first.evaluate((e) => e instanceof HTMLInputElement))) await first.press("Enter");
    await options.first().waitFor({ timeout: 3000 });
    const labels = await options.allTextContents();
    const i = labels.findIndex((l) => norm(l) === wanted);
    const j = i >= 0 ? i : labels.findIndex((l) => wanted.length >= 4 && ` ${norm(l)} `.includes(` ${wanted} `));
    if (j >= 0) await options.nth(j).click();
    await page.waitForTimeout(150);
    return;
  }
  const tag = await first.evaluate((e) => `${e.tagName}:${(e as HTMLInputElement).type}`);
  if (cmp === "file") return first.setInputFiles(cvPath);
  if (cmp === "checked") return v ? first.check() : first.uncheck();
  if (tag.startsWith("SELECT") || tag.endsWith(":radio") || tag.endsWith(":checkbox")) {
    const wanted = (Array.isArray(v) ? v : [String(v)]).map(norm);
    const pick = (label: string, value: string) =>
      wanted.some((w) => {
        const opts = [norm(label), norm(value)];
        if (cmp === "optcontains") return label.includes(String(v));
        return opts.some((o) => o === w || (w.length >= 4 && ` ${o} `.includes(` ${w} `)));
      });
    if (tag.startsWith("SELECT")) {
      const options = await first.evaluate((s) => Array.from((s as HTMLSelectElement).options).map((o) => [o.textContent?.trim() ?? "", o.value]));
      const hit = options.find(([l, val]) => val && pick(l, val));
      if (hit) await first.selectOption(hit[1]);
      return;
    }
    const n = await loc.count();
    for (let i = 0; i < n; i++) {
      const el = loc.nth(i);
      const [label, value] = await el.evaluate((e) => [(e.closest("label")?.textContent ?? "").trim(), (e as HTMLInputElement).value]);
      if (pick(label, value)) await el.check();
    }
    return;
  }
  let text = Array.isArray(v) ? v.join(", ") : String(v);
  if (tag.endsWith(":month")) text = text.slice(0, 7);
  if (cmp === "month") text = text.slice(5, 7);
  if (cmp === "year") text = text.slice(0, 4);
  await first.fill(text);
}

interface FieldResult {
  page: string;
  cv: string;
  sel: string;
  frame?: string;
  ok: boolean;
  expected: string;
  cmp: string;
  actual: Actual;
}

async function waitForWorker(ctx: BrowserContext): Promise<Worker> {
  return ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker", { timeout: 15000 }));
}

async function runCv(cvId: string, forms: Array<FormSpec & { set: string }>, fixtureBase: string, proxyUrl: string | null) {
  const truth = loadTruth(cvId);
  const cvPath = join(BENCH, "fixtures/cvs", cvId, truth.file);
  const ext = join(ROOT, "dist-bench");
  const userDir = mkdtempSync(join(tmpdir(), "af-bench-"));
  // Chromium looks for user-level native messaging hosts inside the profile directory.
  if (MODE === "ext" && BACKEND === "subscription") registerIn(join(userDir, "NativeMessagingHosts"), writeLauncher(userDir), [unpackedExtensionId(ext)]);
  const ctx = await chromium.launchPersistentContext(userDir, {
    channel: "chromium",
    headless: true,
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
    env: { ...process.env, AF_HOST_CACHE: join(BENCH, ".cache-host") } as Record<string, string>,
  });
  const results: FieldResult[] = [];
  const meta: Record<string, unknown> = { cv: cvId };
  try {
    let sw: Worker | null = null;
    if (MODE === "ext") {
      sw = await waitForWorker(ctx);
      await sw.evaluate(
        async ({ base, extras }) => {
          const af = (globalThis as any).applicationFiller;
          if (base) await af.setApiConfig("bench-key-held-by-proxy", base);
          await af.saveSettings({ extras, backend: base ? "api" : "subscription" });
        },
        { base: BACKEND === "api" ? proxyUrl : null, extras: truth.extras },
      );
      const t0 = Date.now();
      meta.profile = await sw.evaluate(
        async (cv) => (globalThis as any).applicationFiller.importCv(cv),
        { name: truth.file, mime: MIME[extname(truth.file)] ?? "application/octet-stream", base64: readFileSync(cvPath).toString("base64") },
      );
      meta.importMs = Date.now() - t0;
    }

    await Promise.all(
      forms.map(async (form) => {
        const page = await ctx.newPage();
        const url = `${fixtureBase}/${form.page}`;
        await page.goto(url, { waitUntil: "load" });
        await page.waitForTimeout(300);
        const initial = await Promise.all(form.fields.map((f) => readField(page, f)));
        if (MODE === "ext" && sw) {
          const report = await sw.evaluate(async (u) => {
            const tabs = await chrome.tabs.query({});
            const tab = tabs.find((t) => t.url === u);
            if (!tab?.id) throw new Error(`tab not found for ${u}`);
            return (globalThis as any).applicationFiller.fillTab(tab.id);
          }, url);
          (meta.fills as unknown[] | undefined)?.push(report) ?? (meta.fills = [{ page: form.page, report }]);
        } else if (MODE === "oracle") {
          for (const f of form.fields) await oracleFill(page, f, truth, cvPath);
        }
        await page.waitForTimeout(500); // let controlled inputs re-render
        for (let i = 0; i < form.fields.length; i++) {
          const f = form.fields[i];
          const actual = await readField(page, f);
          const vs = variants(f);
          const ok = vs.some(({ expect, cmp }) => compare(cmp, resolve(expect, truth), actual, initial[i]));
          const exp = vs.map(({ expect, cmp }) => {
            const r = resolve(expect, truth);
            return `${cmp}:${r === BLANK ? "<blank>" : JSON.stringify(r)}`;
          });
          results.push({ page: form.page, cv: cvId, sel: f.sel, frame: f.frame, ok, expected: exp.join(" | "), cmp: vs[0].cmp, actual });
        }
        if (CHECK_UNDO && sw) {
          const panels = await Promise.all(page.frames().map((fr) => fr.evaluate(() => !!document.getElementById("application-filler-review")).catch(() => false)));
          if (!panels.some(Boolean)) undoProblems.push(`${form.page} [${cvId}]: no review panel shown`);
          await sw.evaluate(async (u) => {
            const tab = (await chrome.tabs.query({})).find((t) => t.url === u);
            await chrome.scripting.executeScript({ target: { tabId: tab!.id!, allFrames: true }, func: () => (globalThis as any).__afUndoAll?.() });
          }, url);
          await page.waitForTimeout(300);
          for (let i = 0; i < form.fields.length; i++) {
            const f = form.fields[i];
            if (f.read) continue; // custom dropdowns can't be undone automatically (by design)
            const after = await readField(page, f);
            // Added blocks stay (the extension never deletes page content) but must be empty again.
            const emptied = initial[i].kind === "missing" && ((after.kind === "text" && !after.value) || (after.kind === "checkbox" && !after.checked));
            if (!emptied && JSON.stringify(after) !== JSON.stringify(initial[i]))
              undoProblems.push(`${form.page} [${cvId}] ${f.sel}: before ${JSON.stringify(initial[i])} after undo ${JSON.stringify(after)}`);
          }
        }
        await page.close();
      }),
    );
  } catch (e) {
    meta.error = e instanceof Error ? e.message : String(e);
  } finally {
    await ctx.close();
    rmSync(userDir, { recursive: true, force: true });
  }
  return { results, meta };
}

interface MemorySpec {
  cv: string;
  first: { page: string; userAnswers: Array<{ sel: string; type: "text" | "click"; value?: string }> };
  second: { page: string; fields: FieldSpec[] };
}

/**
 * Answer-memory check: fill form A, answer its remaining questions as a person would (real
 * keyboard and mouse input), then fill form B, which asks the same things in other words.
 */
async function runMemory(fixtureBase: string) {
  const spec = JSON.parse(readFileSync(join(BENCH, "specs", "memory.json"), "utf8")) as MemorySpec;
  const truth = loadTruth(spec.cv);
  const ext = join(ROOT, "dist-bench");
  const userDir = mkdtempSync(join(tmpdir(), "af-bench-"));
  registerIn(join(userDir, "NativeMessagingHosts"), writeLauncher(userDir), [unpackedExtensionId(ext)]);
  const ctx = await chromium.launchPersistentContext(userDir, {
    channel: "chromium",
    headless: true,
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
    env: { ...process.env, AF_HOST_CACHE: join(BENCH, ".cache-host") } as Record<string, string>,
  });
  const results: FieldResult[] = [];
  let remembered: unknown = null;
  try {
    const sw = await waitForWorker(ctx);
    await sw.evaluate(async (extras) => {
      const af = (globalThis as any).applicationFiller;
      await af.saveSettings({ extras, backend: "subscription", rememberMode: "always" });
    }, truth.extras);
    const cvPath = join(BENCH, "fixtures/cvs", spec.cv, truth.file);
    await sw.evaluate(async (cv) => (globalThis as any).applicationFiller.importCv(cv), {
      name: truth.file, mime: MIME[extname(truth.file)] ?? "application/octet-stream", base64: readFileSync(cvPath).toString("base64"),
    });
    const fill = async (page: Page, url: string) =>
      sw.evaluate(async (u) => {
        const tab = (await chrome.tabs.query({})).find((t) => t.url === u);
        return (globalThis as any).applicationFiller.fillTab(tab!.id);
      }, url);

    const a = await ctx.newPage();
    const urlA = `${fixtureBase}/${spec.first.page}`;
    await a.goto(urlA, { waitUntil: "load" });
    const reportA = await fill(a, urlA);
    log(`form A filled: ${JSON.stringify(reportA.reports?.flatMap((r: { items: Array<{ label: string; value: string; status: string }> }) => r.items.map((i) => `${i.label}=${i.value} [${i.status}]`)))}`);
    for (const u of spec.first.userAnswers) {
      const loc = a.locator(u.sel);
      if (u.type === "text") {
        await loc.click();
        await loc.press("ControlOrMeta+a"); // replace whatever is there, like a person would
        await loc.pressSequentially(u.value!, { delay: 5 });
        await a.keyboard.press("Tab");
      } else await loc.click();
    }
    await a.waitForTimeout(1000); // answers are saved as they change
    remembered = await sw.evaluate(async () => (await (globalThis as any).applicationFiller.getState()).answers);
    await a.close();

    const b = await ctx.newPage();
    const urlB = `${fixtureBase}/${spec.second.page}`;
    await b.goto(urlB, { waitUntil: "load" });
    const initial = await Promise.all(spec.second.fields.map((f) => readField(b, f)));
    await fill(b, urlB);
    await b.waitForTimeout(300);
    for (let i = 0; i < spec.second.fields.length; i++) {
      const f = spec.second.fields[i];
      const actual = await readField(b, f);
      const vs = variants(f);
      const ok = vs.some(({ expect, cmp }) => compare(cmp, resolve(expect, truth), actual, initial[i]));
      const exp = vs.map(({ expect, cmp }) => { const r = resolve(expect, truth); return `${cmp}:${r === BLANK ? "<blank>" : JSON.stringify(r)}`; });
      results.push({ page: spec.second.page, cv: spec.cv, sel: f.sel, ok, expected: exp.join(" | "), cmp: vs[0].cmp, actual });
    }
  } finally {
    await ctx.close();
    rmSync(userDir, { recursive: true, force: true });
  }
  return { results, remembered };
}

async function main() {
  if (SET === "memory") {
    execFileSync("node", [join(ROOT, "scripts/build.mjs"), "--bench"], { cwd: ROOT, stdio: ["ignore", "ignore", "inherit"] });
    const fixtures = await startFixtureServers();
    const { results, remembered } = await runMemory(fixtures.base).finally(() => fixtures.close());
    log(`remembered: ${JSON.stringify((remembered as Array<{ question: string; answer: string }>)?.map((a) => `${a.question} = ${a.answer}`))}`);
    for (const r of results.filter((x) => !x.ok)) log(`MISS ${r.page} ${r.sel} expected ${r.expected} got ${JSON.stringify(r.actual)}`);
    const score = (100 * results.filter((r) => r.ok).length) / results.length;
    log(`score ${score.toFixed(2)} (${results.filter((r) => r.ok).length}/${results.length})`);
    console.log(score.toFixed(2));
    return;
  }
  const specs = loadSpecs();
  if (!specs.length) throw new Error("no specs selected");
  execFileSync("node", [join(ROOT, "scripts/build.mjs"), "--bench"], { cwd: ROOT, stdio: ["ignore", "ignore", "inherit"] });
  const fixtures = await startFixtureServers();
  const proxy = MODE === "ext" && BACKEND === "api" ? await startProxy() : null;

  const byCv = new Map<string, Array<FormSpec & { set: string }>>();
  for (const s of specs) for (const cv of s.cvs) byCv.set(cv, [...(byCv.get(cv) ?? []), s]);

  const t0 = Date.now();
  const runs = await Promise.all([...byCv].map(([cv, forms]) => runCv(cv, forms, fixtures.base, proxy?.url ?? null)));
  fixtures.close();
  proxy?.server.close();

  const results = runs.flatMap((r) => r.results);
  const expectedTotal = specs.reduce((n, s) => n + s.fields.length * s.cvs.length, 0);
  const correct = results.filter((r) => r.ok).length;
  const score = (100 * correct) / expectedTotal; // fields never scored (crash) count as wrong

  mkdirSync(join(BENCH, ".out"), { recursive: true });
  writeFileSync(
    join(BENCH, ".out", `report-${SET}-${MODE}.json`),
    JSON.stringify({ set: SET, mode: MODE, score, correct, total: expectedTotal, seconds: (Date.now() - t0) / 1000, proxy: proxy?.stats, runs }, null, 1),
  );

  const errors = runs.flatMap((r) => (r.meta.error ? [`${r.meta.cv}: ${r.meta.error}`] : []));
  if (CHECK_UNDO) {
    for (const u of undoProblems) log(`UNDO ${u}`);
    log(undoProblems.length ? `undo check FAILED (${undoProblems.length})` : "undo check passed: every field restored, panel shown on every form");
    if (undoProblems.length) errors.push("undo check failed");
  }
  for (const e of errors) log(`ERROR ${e}`);
  for (const r of results.filter((x) => !x.ok))
    log(`MISS ${r.page} [${r.cv}] ${r.frame ? r.frame + " " : ""}${r.sel} expected ${r.expected} got ${JSON.stringify(r.actual)}`);
  log(
    `score ${score.toFixed(2)} (${correct}/${expectedTotal}) in ${((Date.now() - t0) / 1000).toFixed(1)}s` +
      (proxy ? ` | api cache hits ${proxy.stats.hits}, misses ${proxy.stats.misses}, errors ${proxy.stats.errors}, tokens in/out ${proxy.stats.inputTokens}/${proxy.stats.outputTokens}` : ""),
  );
  // A run where a CV import or browser step failed is a crash, not a score: print no number.
  if (errors.length) {
    log("Benchmark run failed (see ERROR lines above); not reporting a score.");
    process.exit(2);
  }
  console.log(score.toFixed(2));
}

main().catch((e) => {
  log(e);
  process.exit(1);
});
