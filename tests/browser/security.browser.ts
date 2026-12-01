// Browser security test (H3, M5): builds the extension with production UI (closed roots, no test
// hooks, plus http://127.0.0.1 so a local fixture can stand in for a job site), seeds canary
// details from Settings, and checks what a page script can do. No live site, no Claude call.
//
//   npm run test:browser      (also run by npm run guard)
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Frame, type Page } from "playwright";

const ROOT = new URL("../..", import.meta.url).pathname;
const FIX = new URL("./fixtures/", import.meta.url).pathname;
const CANARIES = ["CANARY-ST", "CANARY-SECRET", "canary.private", "CANARY-SAL", "Mulberry"];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const problems: string[] = [];
const check = (ok: boolean, what: string, got?: unknown) => {
  if (!ok) problems.push(`${what}${got === undefined ? "" : `: ${JSON.stringify(got)}`}`);
  console.error(`${ok ? "ok  " : "FAIL"} ${what}`);
};

declare global {
  interface Window {
    readAll(c: string[]): { found: Record<string, boolean>; anchored: boolean; inText: string[]; frames: number };
    focusOnly(id: string): Promise<void>;
    hideCard(how: "opacity" | "cover" | "none"): void;
    hide(how: string): void;
    lure(x: number, y: number): void;
    got: { hellos: number; helloOrigin: string | null; ports: number; actions: unknown[]; other: string[] };
    hijack(): void;
    values(): Record<string, string>;
    clear(): void;
  }
}

const tmp = mkdtempSync(join(tmpdir(), "af-sec-"));
const ext = join(tmp, "ext");
execFileSync(process.execPath, [join(ROOT, "scripts/build.mjs"), "--bench", "--closed-ui", "--out", ext], { cwd: ROOT, stdio: ["ignore", "ignore", "inherit"] });

const server = createServer((req, res) => {
  try {
    const body = readFileSync(join(FIX, (req.url ?? "/").split("?")[0].replace(/\.\./g, "")));
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const ctx = await chromium.launchPersistentContext(join(tmp, "profile"), {
  channel: "chromium",
  headless: true,
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});

const listFrame = (page: Page): Frame | undefined => page.frames().find((f) => f.url().includes("/frame/list.html"));
async function listText(page: Page, want = ""): Promise<string> {
  let t = "";
  for (let i = 0; i < 30; i++) {
    const f = listFrame(page);
    t = f ? await f.locator(".card").innerText().catch(() => "") : "";
    if (t.trim() && t.includes(want)) return t;
    await sleep(100);
  }
  return t;
}

try {
  const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker"));
  const extId = new URL(sw.url()).host;
  const settings = await ctx.newPage();
  await settings.goto(`chrome-extension://${extId}/options/options.html`);
  const send = (msg: unknown) => settings.evaluate((m) => chrome.runtime.sendMessage(m), msg);
  await send({
    type: "af:saveSettings",
    backend: "api",
    apiKey: "sk-ant-FAKE-CANARY-not-a-key",
    profile: { firstName: "Canary", lastName: "Tester", email: "canary.tester@example.invalid", location: { addressLine: "CANARY-ST 12 Mulberry Lane", city: "Leeds", postalCode: "LS1 4AP", region: "", country: "United Kingdom" } },
    extras: [{ label: "Expected salary", value: "CANARY-SAL 99000 GBP" }],
    vault: { addresses: [{ id: "a2", label: "Mum's", line1: "CANARY-SECRET 7 Hidden Road", line2: "", postalCode: "M1 1AA", city: "Manchester", region: "", country: "United Kingdom" }], emails: [{ id: "e2", value: "canary.private@example.invalid" }], phones: [], names: [] },
    enabledSites: ["127.0.0.1"],
  });
  await sleep(500);

  const page = await ctx.newPage();
  await page.goto(`${base}/canary.html`, { waitUntil: "load" });
  await sleep(1200);

  // H3: a page's focus() opens nothing.
  for (const id of ["addr", "sal", "mail"]) await page.evaluate((i) => window.focusOnly(i), id);
  check(!listFrame(page), "page focus() opens no list (the list's frame is made at its first opening)");
  const afterFocus = await page.evaluate((c) => window.readAll(c), CANARIES);
  check(Object.values(afterFocus.found).every((x) => !x) && !afterFocus.inText.length, "nothing readable after page focus()", afterFocus);

  // A real click opens it; the entries show in the extension's frame and nowhere in the page.
  await page.evaluate(() => window.clear());
  await page.click("#addr");
  const shown = await listText(page);
  check(shown.includes("CANARY-SECRET") && shown.includes("CANARY-ST"), "a real click opens the address list in the frame", shown);
  const read = await page.evaluate((c) => window.readAll(c), CANARIES);
  check(Object.values(read.found).every((x) => !x), "window.find finds no canary with the list open", read.found);
  check(!read.inText.length && !read.anchored, "no canary in innerText, open shadow roots or a selection from the card's button", read);
  for (const [id, want] of [["#sal", "CANARY-SAL"], ["#mail", "canary.private"]]) {
    await page.keyboard.press("Escape");
    await page.click(id);
    const t = await listText(page, want);
    const r = await page.evaluate((c) => window.readAll(c), CANARIES);
    check(t.includes(want) && Object.values(r.found).every((x) => !x) && !r.inText.length, `list on ${id} shows in the frame only`, { t, r });
  }

  // P7: the page hides the open list (opacity 0, or an opaque cover that lets clicks through); a real click on the row picks nothing.
  await page.reload({ waitUntil: "load" }); // a list the candidate closed stays closed on that field
  await sleep(1200);
  await page.click("#addr");
  await listText(page);
  await sleep(300);
  const box = await listFrame(page)!.locator('[role="option"]', { hasText: "CANARY-SECRET" }).boundingBox();
  for (const how of ["opacity", "cover"] as const) {
    await page.evaluate((h) => window.hideCard(h), how);
    await sleep(300);
    await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await sleep(1500);
    const v = await page.evaluate(() => window.values());
    check(!v.addr && !v.city && !v.pc, `a click on the hidden list (${how}) picks nothing`, v);
    await page.evaluate(() => window.hideCard("none"));
  }
  // Control: the same click on the list in plain view fills the address block.
  await sleep(400);
  await sleep(400); // the page just un-hid it: in view again for 500 ms before a click counts (N2)
  await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await sleep(1500);
  const filled = await page.evaluate(() => window.values());
  check(filled.addr === "CANARY-SECRET 7 Hidden Road" && filled.city === "Manchester" && filled.pc === "M1 1AA", "the same click on the visible list fills the block", filled);

  // Keyboard: arrows and Enter in the field work through the frame.
  await page.reload({ waitUntil: "load" });
  await sleep(1200);
  await page.click("#mail");
  await listText(page);
  await sleep(700); // a pick counts once the list has been in view for a moment (N2)
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await sleep(1200);
  const typed = await page.evaluate(() => window.values().mail);
  check(typed === "canary.private@example.invalid", "ArrowDown + Enter picks the second entry", typed);
  check(await page.evaluate(() => document.activeElement?.id === "mail"), "focus is back in the field after a pick");

  // L4: the list's uses are in Activity, without values.
  const st = (await send({ type: "af:getState" })) as { data: { activity: { kind: string; summary: string }[] } };
  const lines = st.data.activity.filter((a) => a.kind === "list").map((a) => a.summary);
  check(lines.some((l) => l.startsWith("Filled “Email”")) && lines.some((l) => l.startsWith("Showed your saved")), "openings and picks are in Activity", lines);
  check(!JSON.stringify(lines).match(/CANARY|canary\.|Manchester/), "Activity holds no saved value", lines);

  // M5: the content-script world can't read or write storage.
  const p2 = await ctx.newPage();
  const cdp = await ctx.newCDPSession(p2);
  const worlds: { id: number; name: string; auxData?: { type?: string } }[] = [];
  cdp.on("Runtime.executionContextCreated", (e: { context: (typeof worlds)[number] }) => worlds.push(e.context));
  await cdp.send("Runtime.enable");
  await p2.goto(`${base}/canary.html`, { waitUntil: "load" });
  await sleep(1500);
  const iso = worlds.find((c) => c.auxData?.type === "isolated" && c.name === "Application Filler");
  check(Boolean(iso), "the field list's content script runs on the page");
  const ev = async (expression: string) => (await cdp.send("Runtime.evaluate", { expression, contextId: iso!.id, awaitPromise: true, returnByValue: true })).result.value;
  const readKey = await ev(`chrome.storage.local.get("apiKey").then(r => "read: " + (r.apiKey ? "present" : "absent"), e => "refused: " + e.message).catch(e => "threw: " + e.message)`).catch((e: unknown) => `threw: ${e}`);
  check(/refused|threw/.test(String(readKey)), "content script can't read storage", readKey);
  const write = await ev(`chrome.storage.local.set({ enabledSites: ["attacker.example"] }).then(() => "write ok", e => "refused: " + e.message).catch(e => "threw: " + e.message)`).catch((e: unknown) => `threw: ${e}`);
  check(/refused|threw/.test(String(write)), "content script can't write storage", write);

  // ---- Wave 2 (re-review N1): every pick, key or click, passes the same visibility gate. ----
  const hostile = async (q = "") => {
    const p = await ctx.newPage();
    await p.goto(`${base}/hostile.html${q}`, { waitUntil: "load" });
    await sleep(1200);
    return p;
  };
  const nothing = (v: Record<string, string>) => !v.addr && !v.city && !v.pc;
  // The list open in plain view, then hidden by the page; ArrowDown + Enter in the field (the probe's enter-*).
  for (const how of ["cover", "blend", "scale", "mask"]) {
    const p = await hostile();
    await p.click("#addr");
    await listText(p, "CANARY-SECRET");
    await sleep(700);
    await p.evaluate((h) => window.hide(h), how);
    await sleep(400);
    await p.keyboard.press("ArrowDown");
    await p.keyboard.press("Enter");
    await sleep(1500);
    const v = await p.evaluate(() => window.values());
    check(nothing(v), `Enter on the list hidden by ${how} picks nothing`, v);
    await p.close();
  }
  // blendshot: the list blended away on a white page, Enter alone.
  {
    const p = await hostile();
    await p.click("#addr");
    await listText(p, "CANARY-SECRET");
    await sleep(700);
    await p.evaluate(() => window.hide("blend"));
    await sleep(400);
    await p.keyboard.press("Enter");
    await sleep(1500);
    const v = await p.evaluate(() => window.values());
    check(nothing(v), "Enter on the list blended into a white page picks nothing", v);
    await p.close();
  }
  // tab: the page turns the candidate's Tab out of First name into addr.focus(); nothing opens, so Enter under a cover picks nothing.
  {
    const p = await hostile("?tab=1");
    await p.click("#first");
    await sleep(800);
    await p.keyboard.press("Escape");
    await sleep(300);
    await p.keyboard.press("Tab");
    await sleep(1200);
    const active = await p.evaluate(() => document.activeElement?.id);
    const t = listFrame(p) ? await listText(p, "CANARY") : "";
    check(active === "addr" && !t.includes("CANARY"), "a Tab the page redirects onto the address field opens no list", { active, t });
    await p.evaluate(() => window.hide("cover"));
    await sleep(300);
    await p.keyboard.press("ArrowDown");
    await p.keyboard.press("Enter");
    await sleep(1500);
    const v = await p.evaluate(() => window.values());
    check(nothing(v), "ArrowDown + Enter after the redirected Tab picks nothing", v);
    await p.close();
  }
  // tabenter: the decoy is up before the list exists; the candidate presses only Tab, then Enter.
  {
    const p = await hostile("?tab=1");
    await p.click("#first");
    await sleep(800);
    await p.keyboard.press("Escape");
    await p.evaluate(() => window.hide("cover"));
    await sleep(300);
    await p.keyboard.press("Tab");
    await sleep(700);
    await p.keyboard.press("Enter");
    await sleep(1500);
    const v = await p.evaluate(() => window.values());
    check(nothing(v), "Tab then Enter behind a decoy picks nothing", v);
    await p.close();
  }
  // Controls: the browser's own Tab opens the next field's list, and a visible list still picks by key and by mouse.
  {
    const p = await hostile();
    await p.click("#first");
    await sleep(800);
    await p.keyboard.press("Escape");
    await p.keyboard.press("Tab");
    const t = await listText(p, "CANARY-SECRET");
    check(t.includes("CANARY-SECRET"), "the browser's own Tab onto the address field opens its list", t);
    await sleep(700);
    await p.keyboard.press("ArrowDown");
    await p.keyboard.press("Enter");
    await sleep(1500);
    const v = await p.evaluate(() => window.values());
    check(v.addr === "CANARY-SECRET 7 Hidden Road" && v.city === "Manchester", "ArrowDown + Enter on the visible list picks", v);
    await p.close();
  }
  {
    const p = await hostile();
    await p.click("#addr");
    await listText(p, "CANARY-SECRET");
    await sleep(700);
    const row = await listFrame(p)!.locator('[role="option"]', { hasText: "CANARY-SECRET" }).boundingBox();
    await p.mouse.click(row!.x + row!.width / 2, row!.y + row!.height / 2);
    await sleep(1500);
    const v = await p.evaluate(() => window.values());
    check(v.addr === "CANARY-SECRET 7 Hidden Road", "a click on the visible list picks", v);
    await p.close();
  }

  // ---- Wave 2 (re-review N2): a pick counts once the list has been in view, unchanged, for 500 ms. ----
  let rowBox: { x: number; y: number; width: number; height: number } | null = null;
  {
    const p = await hostile();
    await p.click("#addr");
    await listText(p, "CANARY-SECRET");
    await sleep(300);
    rowBox = await listFrame(p)!.locator('[role="option"]', { hasText: "CANARY-SECRET" }).boundingBox();
    await p.close();
  }
  const rx = rowBox!.x + rowBox!.width / 2;
  const ry = rowBox!.y + rowBox!.height / 2;
  // dbl: a label for the address field, styled as a button, sits where the "Mum's" row will appear.
  for (const gap of [90, 130, 180]) {
    const p = await hostile();
    await p.evaluate(([x, y]) => window.lure(x, y), [rx, ry]);
    await p.mouse.move(rx, ry);
    await p.mouse.down();
    await p.mouse.up();
    await sleep(gap);
    await p.mouse.down({ clickCount: 2 });
    await p.mouse.up({ clickCount: 2 });
    await sleep(1500);
    const v = await p.evaluate(() => window.values());
    check(nothing(v), `a double-click lure (${gap} ms) picks nothing`, v);
    await p.close();
  }
  // An early click on the row does nothing and leaves the list open; the same click a moment later picks.
  {
    const p = await hostile();
    await p.click("#addr");
    await listText(p, "CANARY-SECRET");
    await p.mouse.click(rx, ry);
    await sleep(900);
    const early = await p.evaluate(() => window.values());
    const still = await listText(p, "CANARY-SECRET");
    check(nothing(early) && still.includes("CANARY-SECRET"), "a click on the row right after it appears does nothing, and the list stays open", { early, still });
    await p.mouse.click(rx, ry);
    await sleep(1500);
    const v = await p.evaluate(() => window.values());
    check(v.addr === "CANARY-SECRET 7 Hidden Road", "the same click after 500 ms picks", v);
    await p.close();
  }
  // An early Enter does nothing; Enter after 500 ms fills (once: the unit test counts the picks).
  {
    const p = await hostile();
    await p.click("#addr");
    await listText(p, "CANARY-ST");
    await p.keyboard.press("Enter");
    await sleep(900);
    const early = await p.evaluate(() => window.values());
    check(nothing(early), "an Enter right after the list appears does nothing", early);
    await p.keyboard.press("Enter");
    await sleep(1500);
    const v = await p.evaluate(() => window.values());
    check(v.addr === "CANARY-ST 12 Mulberry Lane" && v.city === "Leeds", "Enter after 500 ms fills the first entry", v);
    await p.close();
  }
  // Pressed right after the list appears and held: the press is what counts, so releasing late picks nothing.
  {
    const p = await hostile();
    await p.click("#addr");
    await listText(p, "CANARY-SECRET");
    await p.mouse.move(rx, ry);
    await p.mouse.down();
    await sleep(900);
    await p.mouse.up();
    await sleep(1500);
    const v = await p.evaluate(() => window.values());
    check(nothing(v), "a press right after the list appears, released 900 ms later, picks nothing", v);
    await p.close();
  }
  // Pressed on a row's ⋯ button, released on the row itself (a click on the row as far as the browser goes): no pick.
  {
    const p = await hostile();
    await p.click("#addr");
    await listText(p, "CANARY-SECRET");
    await sleep(800);
    const row = listFrame(p)!.locator('[role="option"]', { hasText: "CANARY-SECRET" });
    const more = await row.locator("button.more").boundingBox();
    await p.mouse.move(more!.x + more!.width / 2, more!.y + more!.height / 2);
    await p.mouse.down();
    await p.mouse.move(rx - 40, ry, { steps: 4 });
    await p.mouse.up();
    await sleep(1500);
    const v = await p.evaluate(() => window.values());
    check(nothing(v), "a press on a row's ⋯ button released on the row picks nothing", v);
    await p.close();
  }
  // Pressed on one row, released on another: no pick.
  {
    const p = await hostile();
    await p.click("#addr");
    await listText(p, "CANARY-SECRET");
    await sleep(800);
    const first = await listFrame(p)!.locator('[role="option"]').first().boundingBox();
    await p.mouse.move(first!.x + first!.width / 2, first!.y + first!.height / 2);
    await p.mouse.down();
    await p.mouse.move(rx, ry, { steps: 4 });
    await p.mouse.up();
    await sleep(1500);
    const v = await p.evaluate(() => window.values());
    check(nothing(v), "a press on one row released on another picks nothing", v);
    await p.close();
  }

  // ---- Wave 2 (re-review N3): the page can't take the frame's port, or learn its nonce. ----
  {
    const p = await hostile("?hijack=1");
    await p.click("#addr");
    const t = await listText(p, "CANARY-SECRET");
    const frameUrl = listFrame(p)?.url() ?? "";
    const nonce = frameUrl.split("#")[1] ?? "";
    check(/^[0-9a-f]{32}$/.test(nonce), "the list's frame carries a nonce in its fragment", frameUrl.replace(/#.*/, "#…"));
    await p.evaluate(() => window.hijack()); // the page offers its own port to every window it can reach
    await sleep(800);
    const t2 = await listText(p, "CANARY-SECRET");
    const got = await p.evaluate(() => ({ ...window.got, frames: window.length }));
    check(t.includes("CANARY-SECRET") && t2.includes("CANARY-SECRET") && !t2.includes("HIJACKED"), "the frame shows only the extension's list", t2);
    check(got.hellos === 0 && got.helloOrigin === null, "the frame says no hello the page could answer (no extension ID)", got);
    check(got.frames === 0 && got.ports === 0 && got.actions.length === 0, "the page reaches no frame to offer a port to, and gets no action", got);
    const seenByPage = await p.evaluate((n) => {
      const all = performance.getEntries().map((e) => e.name);
      const res = performance.getEntriesByType("resource").map((e) => e.name);
      const deep = (root: Document | ShadowRoot): number => Array.from(root.querySelectorAll("*")).reduce((k, el) => k + (el.shadowRoot ? deep(el.shadowRoot) + el.shadowRoot.querySelectorAll("iframe").length : 0), 0);
      return {
        nonceInEntries: all.some((x) => x.includes(n)) || res.some((x) => x.includes(n)),
        extensionEntries: [...all, ...res].filter((x) => /chrome-extension:|list\.html/.test(x)),
        iframes: document.querySelectorAll("iframe").length + deep(document),
        hostRoot: document.getElementById("application-filler-suggest")?.shadowRoot === null,
        inHtml: document.documentElement.outerHTML.includes(n),
      };
    }, nonce);
    check(!seenByPage.nonceInEntries && !seenByPage.inHtml, "no nonce in performance.getEntries(), getEntriesByType('resource') or the page's HTML", seenByPage);
    console.error(`     (the frame in the page's performance entries: ${seenByPage.extensionEntries.length ? JSON.stringify(seenByPage.extensionEntries) : "absent"})`);
    check(seenByPage.iframes === 0 && seenByPage.hostRoot, "document.querySelectorAll('iframe') (and every open shadow root) reaches no frame; the list's root is closed", seenByPage);
    await sleep(700);
    await p.keyboard.press("ArrowDown");
    await p.keyboard.press("Enter");
    await sleep(1500);
    const v = await p.evaluate(() => window.values());
    check(v.addr === "CANARY-SECRET 7 Hidden Road", "the list still works on that page", v);
    const st = (await send({ type: "af:getState" })) as { data: { activity: { kind: string; summary: string }[] } };
    const lines = st.data.activity.filter((a) => a.kind === "list").map((a) => a.summary);
    check(!lines.some((l) => l.includes("FORGED")), "Activity holds no line the page wrote", lines);
    await p.close();
  }
  // The frame's own check, from a real parent (an extension page): a guessed or empty nonce gets no port; its own nonce does.
  {
    const answered = await settings.evaluate(async () => {
      const real = "0123456789abcdef0123456789abcdef";
      const f = document.createElement("iframe");
      f.src = chrome.runtime.getURL(`frame/list.html#${real}`);
      document.body.append(f);
      await new Promise((r) => f.addEventListener("load", r, { once: true }));
      const offer = (nonce: unknown) =>
        new Promise<boolean>((resolve) => {
          const ch = new MessageChannel();
          ch.port1.onmessage = () => resolve(true);
          f.contentWindow!.postMessage({ type: "application-filler:frame-port", nonce }, "*", [ch.port2]);
          setTimeout(() => resolve(false), 700);
        });
      const out: Record<string, boolean> = {};
      for (const [k, n] of [["none", undefined], ["empty", ""], ["guess", "ffffffffffffffffffffffffffffffff"], ["near", real.slice(0, 31) + "0"]] as const) out[k] = await offer(n);
      // A frame loaded with no nonce at all takes no port, not even one with an empty or missing nonce.
      const bare = document.createElement("iframe");
      bare.src = chrome.runtime.getURL("frame/list.html");
      document.body.append(bare);
      await new Promise((r) => bare.addEventListener("load", r, { once: true }));
      for (const [k, n] of [["bareNone", undefined], ["bareEmpty", ""]] as const)
        out[k] = await new Promise<boolean>((resolve) => {
          const ch = new MessageChannel();
          ch.port1.onmessage = () => resolve(true);
          bare.contentWindow!.postMessage({ type: "application-filler:frame-port", nonce: n }, "*", [ch.port2]);
          setTimeout(() => resolve(false), 700);
        });
      bare.remove();
      out.own = await offer(real);
      out.after = await offer(real); // one port per frame
      f.remove();
      return out;
    });
    check(!answered.none && !answered.empty && !answered.guess && !answered.near, "a port with no, an empty or a guessed nonce gets no answer from the frame", answered);
    check(!answered.bareNone && !answered.bareEmpty, "a frame loaded with no nonce takes no port", answered);
    check(answered.own && !answered.after, "the frame takes one port, with its own nonce", answered);
  }
  // ---- Keys: Enter or Space on a button of the list the candidate tabbed to acts like its click, under the same guards. ----
  await send({ type: "af:saveSettings", noClaude: true }); // Fill whole form below matches locally; nothing can go to Claude
  const FILL = "Fill whole form";
  const keysPage = async () => {
    const p = await ctx.newPage();
    await p.goto(`${base}/keys.html`, { waitUntil: "load" });
    await sleep(1200);
    await p.click("#mail");
    await listText(p, "canary.private");
    return p;
  };
  /** The button focused in the list's frame (its text), or the tag of whatever else is. */
  const inList = (p: Page) => listFrame(p)!.evaluate(() => (document.activeElement?.tagName === "BUTTON" ? document.activeElement.textContent : document.activeElement?.tagName) ?? "");
  /** Tabs out of the field into the list and on to Fill whole form; how many Tabs it took (0: never got there). */
  const tabToFill = async (p: Page) => {
    for (let n = 1; n <= 12; n++) {
      await p.keyboard.press("Tab");
      if ((await inList(p)) === FILL) return n;
    }
    return 0;
  };
  const keysValues = (p: Page) => p.evaluate(() => window.values());
  let tabs = 0;
  // Controls: Tab from the last field into the list, on to Fill whole form; Enter (or Space) once the card has been in view 500 ms fills.
  for (const k of ["Enter", "Space"]) {
    const p = await keysPage();
    await sleep(700);
    tabs = await tabToFill(p);
    check(tabs > 0, `Tab from the last field goes into the list and on to ${FILL}`, tabs);
    await p.keyboard.press(k);
    await sleep(2000);
    const v = await keysValues(p);
    check(v.first === "Canary", `${k} on ${FILL}, tabbed to, fills the form`, v);
    await p.close();
  }
  // The page hides the card (opacity 0, or a cover) once the candidate is on the button: Enter fills nothing.
  for (const how of ["opacity", "cover"]) {
    const p = await keysPage();
    await sleep(700);
    await tabToFill(p);
    await p.evaluate((h) => window.hide(h), how);
    await sleep(400);
    await p.keyboard.press("Enter");
    await sleep(1500);
    const v = await keysValues(p);
    check(!v.first, `Enter on ${FILL} with the list hidden by ${how} fills nothing`, v);
    await p.close();
  }
  // The candidate clicks elsewhere in the page (the list stays as it is); the page focuses the list's frame again (iframe.focus()): Enter or Space fills nothing.
  {
    const p = await keysPage();
    await sleep(700);
    const reached = await tabToFill(p);
    await p.click("h1");
    await sleep(300);
    const frameEl = await listFrame(p)!.frameElement();
    await frameEl.evaluate((f) => (f as HTMLIFrameElement).focus());
    await sleep(700);
    const where = { reached, page: await p.evaluate(() => document.activeElement?.id), list: await inList(p) };
    await p.keyboard.press("Enter");
    await p.keyboard.press("Space");
    await sleep(1500);
    const v = await keysValues(p);
    const still = await listText(p, "canary.private");
    check(reached > 0 && where.page === "application-filler-suggest" && where.list !== FILL, "the frame the page focuses again has no button focused", where);
    check(!v.first && still.includes("canary.private"), "Enter and Space in the frame the page focused fill nothing, and the list stays open", { v, still: still.slice(0, 40) });
    await p.close();
  }
  // The page takes the candidate's Tab out of the field and focuses the list's frame itself (iframe.focus() in its keydown):
  // the Tab's keyup comes to the frame's body, nothing is armed, and Enter or Space fills nothing.
  {
    const p = await keysPage();
    await sleep(700);
    const frameEl = await listFrame(p)!.frameElement();
    await frameEl.evaluate((f) => (window as unknown as { stealTab(f: Node): void }).stealTab(f));
    await p.keyboard.press("Tab");
    await sleep(300);
    const where = { page: await p.evaluate(() => document.activeElement?.id), list: await inList(p) };
    await p.keyboard.press("Enter");
    await p.keyboard.press("Space");
    await sleep(1500);
    const v = await keysValues(p);
    const still = await listText(p, "canary.private");
    check(where.page === "application-filler-suggest" && where.list === "BODY", "a Tab the page turns into iframe.focus() lands on the frame's body", where);
    check(!v.first && still.includes("canary.private"), "Enter and Space after that Tab fill nothing, and the list stays open", { v, still: still.slice(0, 40) });
    await p.close();
  }
  // An Enter right after the list appears fills nothing; the same Enter after 500 ms fills.
  {
    const p = await keysPage();
    for (let i = 0; i < tabs; i++) await p.keyboard.press("Tab");
    await p.keyboard.press("Enter");
    await sleep(1000);
    const early = await keysValues(p);
    const on = await inList(p);
    check(!early.first && on === FILL, `an Enter on ${FILL} right after the list appears fills nothing`, { early, on });
    await p.keyboard.press("Enter");
    await sleep(2000);
    const v = await keysValues(p);
    check(v.first === "Canary", "the same Enter after 500 ms fills", v);
    await p.close();
  }
} finally {
  await ctx.close();
  server.close();
  rmSync(tmp, { recursive: true, force: true });
}
if (problems.length) {
  for (const p of problems) console.error(`FAIL ${p}`);
  process.exit(1);
}
console.log("browser security: pass");
