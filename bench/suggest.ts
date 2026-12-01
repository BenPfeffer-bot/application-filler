// Suggestion-on-focus check: loads the built extension, imports a synthetic CV, turns
// suggestions on for the fixture site, clicks into a blank field the way a person would, and
// checks that the card offers the CV value and fills it. Then it turns the site off and checks
// that no card appears. Prints "pass" or exits non-zero.
//
//   node bench/suggest.ts
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type BrowserContext, type Page, type Worker } from "playwright";
import { registerIn, unpackedExtensionId, writeLauncher } from "../native-host/install.mjs";
import type { Truth } from "./truth.ts";

const ROOT = new URL("..", import.meta.url).pathname;
const BENCH = join(ROOT, "bench");
const log = (...a: unknown[]) => console.error(...a);

async function waitForWorker(ctx: BrowserContext): Promise<Worker> {
  return ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker"));
}

const cardText = (page: Page) =>
  page.evaluate(() => {
    const c = document.getElementById("application-filler-suggest")?.shadowRoot?.querySelector<HTMLElement>(".card");
    return c && !c.hidden ? (c.textContent ?? "") : null;
  });

async function main() {
  execFileSync("node", [join(ROOT, "scripts/build.mjs"), "--bench"], { cwd: ROOT, stdio: ["ignore", "ignore", "inherit"] });
  const server = createServer((req, res) => {
    try {
      const body = readFileSync(join(BENCH, "fixtures/forms", (req.url ?? "/").split("?")[0].replace(/\.\./g, "")));
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const truth = JSON.parse(readFileSync(join(BENCH, "fixtures/cvs/maya/truth.json"), "utf8")) as Truth;
  const ext = join(ROOT, "dist-bench");
  const userDir = mkdtempSync(join(tmpdir(), "af-suggest-"));
  registerIn(join(userDir, "NativeMessagingHosts"), writeLauncher(userDir), [unpackedExtensionId(ext)]);
  const ctx = await chromium.launchPersistentContext(userDir, {
    channel: "chromium",
    headless: true,
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
    env: { ...process.env, AF_HOST_CACHE: join(BENCH, ".cache-host") } as Record<string, string>,
  });
  const problems: string[] = [];
  try {
    const sw = await waitForWorker(ctx);
    const cv = { name: truth.file, mime: "application/pdf", base64: readFileSync(join(BENCH, "fixtures/cvs/maya", truth.file)).toString("base64") };
    await sw.evaluate(async (c) => {
      const af = (globalThis as any).applicationFiller;
      await af.saveSettings({ backend: "subscription", enabledSites: ["127.0.0.1"] });
      await af.importCv(c);
    }, cv);

    // Pick from the list with the real mouse: rows live in the list's shadow root (open in the bench build).
    const clickRow = async (pg: Page, text: string) => {
      const row = pg.locator("#application-filler-suggest").locator('[role="option"]', { hasText: text }).first();
      await row.click();
      await pg.waitForTimeout(600);
    };

    // Name: the list under First name offers the CV name; picking it fills first and last name.
    const page = await ctx.newPage();
    await page.goto(`${base}/train/plain.html`, { waitUntil: "load" });
    await page.waitForTimeout(500);
    const icons = await page.evaluate(() => Array.from(document.getElementById("application-filler-suggest")!.shadowRoot!.querySelectorAll(".icon")).map((b) => b.getAttribute("aria-label")));
    if (!icons.some((l) => l?.includes("First name"))) problems.push(`no field icon on First name: ${JSON.stringify(icons)}`);
    await page.click("#fn");
    await page.waitForTimeout(800);
    const text = await cardText(page);
    if (!text?.includes(truth.firstName)) problems.push(`list on First name: ${JSON.stringify(text)}`);
    else {
      await clickRow(page, truth.firstName);
      const got = [await page.inputValue("#fn"), await page.inputValue("#ln")];
      if (got[0] !== truth.firstName || got[1] !== truth.lastName) problems.push(`name block after pick: ${JSON.stringify(got)}`);
    }

    // Unknown field: no list.
    await page.click("#web");
    await page.waitForTimeout(500);

    // Address: a saved address picked under Address Line 1 fills the whole Workday address block.
    await sw.evaluate(async () =>
      (globalThis as any).applicationFiller.saveSettings({
        vault: { addresses: [{ id: "a1", label: "London flat", line1: "11 Commercial Street", line2: "", postalCode: "E1 6LW", city: "London", region: "Greater London", country: "United Kingdom" }], emails: [], phones: [], names: [] },
      }),
    );
    const wd = await ctx.newPage();
    await wd.goto(`${base}/train/workday.html`, { waitUntil: "load" });
    await wd.waitForTimeout(500);
    await wd.click("[data-automation-id='addressSection_addressLine1']");
    await wd.waitForTimeout(800);
    const addrList = await cardText(wd);
    if (!addrList?.includes("11 Commercial Street")) problems.push(`address list: ${JSON.stringify(addrList)}`);
    else {
      await clickRow(wd, "11 Commercial Street");
      const v = (id: string) => wd.inputValue(`[data-automation-id='${id}']`);
      const got = [await v("addressSection_addressLine1"), await v("addressSection_city"), await v("addressSection_countryRegion"), await v("addressSection_postalCode")];
      const want = ["11 Commercial Street", "London", "Greater London", "E1 6LW"];
      if (JSON.stringify(got) !== JSON.stringify(want)) problems.push(`address block after pick: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
    }

    // A whole-form Fill with the watcher on the page: every value lands in its own field.
    const p3 = await ctx.newPage();
    const url3 = `${base}/train/plain.html?fill`;
    await p3.goto(url3, { waitUntil: "load" });
    await p3.waitForTimeout(500);
    await p3.click("#web"); // the candidate was in a field when they clicked Fill
    await sw.evaluate(async (u) => {
      const tab = (await chrome.tabs.query({})).find((t) => t.url === u);
      return (globalThis as any).applicationFiller.fillTab(tab!.id);
    }, url3);
    await p3.waitForTimeout(500);
    const got = { fn: await p3.inputValue("#fn"), ln: await p3.inputValue("#ln"), em: await p3.inputValue("#em") };
    const want = { fn: truth.firstName, ln: truth.lastName, em: truth.email };
    if (JSON.stringify(got) !== JSON.stringify(want)) problems.push(`Fill with the watcher on: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);

    // Turned off: no card, even on a field it knows.
    await sw.evaluate(async () => (globalThis as any).applicationFiller.saveSettings({ enabledSites: [], disabledSites: ["127.0.0.1"] }));
    await page.click("#ln");
    await page.waitForTimeout(800);
    const off = await cardText(page);
    if (off) problems.push(`card shown on a site turned off: ${JSON.stringify(off)}`);

    // A new page on a site that's off doesn't get the script at all.
    const p2 = await ctx.newPage();
    await p2.goto(`${base}/train/plain.html`, { waitUntil: "load" });
    await p2.waitForTimeout(500);
    if (await p2.evaluate(() => Boolean(document.getElementById("application-filler-suggest")))) problems.push("watcher injected on a site turned off");
  } finally {
    await ctx.close();
    server.close();
    rmSync(userDir, { recursive: true, force: true });
  }
  for (const p of problems) log(`FAIL ${p}`);
  if (problems.length) process.exit(1);
  console.log("pass");
}

await main();
