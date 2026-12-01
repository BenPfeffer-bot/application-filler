// Wave 3 (owner rulings 2026-12-01). T6: a new install starts on the API key; an install from
// before keeps how it sent. T1 (Edge Add-ons policy 1.5.3): nothing goes to Claude before the
// candidate allows it in the extension's own page, for the way it goes; "Don't send anything to
// Claude" blocks every path; Delete all data clears the consent.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DraftInput } from "../src/core/drafts.ts";
import { MATCH_SYSTEM_PROMPT } from "../src/core/llmMatcher.ts";
import { chromeStub } from "./chromeStub.ts";

const llm = vi.hoisted(() => ({
  parseApi: vi.fn(async () => ({ firstName: "Ada" })),
  parseSub: vi.fn(async () => ({ firstName: "Ada" })),
  matchApi: vi.fn(async () => ({ assignments: [] })),
  matchSub: vi.fn(async () => ({ assignments: [] })),
  draftApi: vi.fn(async () => ({ answer: "x", based_on: [] })),
  draftSub: vi.fn(async () => ({ answer: "x", based_on: [] })),
  ping: vi.fn(async () => "Claude Code"),
}));
vi.mock("../src/llm/claude.ts", async (orig) => ({
  ...(await orig<object>()),
  parseCvWithClaude: llm.parseApi,
  claudeMatcher: () => ({ matchFields: llm.matchApi }),
  claudeDrafter: () => ({ draft: llm.draftApi }),
}));
vi.mock("../src/llm/subscription.ts", async (orig) => ({
  ...(await orig<object>()),
  parseCvWithSubscription: llm.parseSub,
  subscriptionMatcher: () => ({ matchFields: llm.matchSub }),
  subscriptionDrafter: () => ({ draft: llm.draftSub }),
  pingSubscription: llm.ping,
}));

const CV = { name: "cv.txt", mime: "text/plain", base64: btoa("Ada Lovelace, engineer") };
const DRAFT = { question: "Why us?", limit: { chars: 500 }, posting: "We build engines.", pageTitle: "Acme", tone: "direct", variant: "default" } as unknown as DraftInput;
const MATCH = { type: "af:match", req: { system: MATCH_SYSTEM_PROMPT, user: "fields" } };
const allSends = () => Object.values(llm).reduce((n, f) => n + f.mock.calls.length, 0);

beforeEach(() => {
  for (const f of Object.values(llm)) f.mockClear();
});
afterEach(() => vi.unstubAllGlobals());

async function worker(storage: Record<string, unknown>) {
  const c = chromeStub({ storage: { profile: { firstName: "Ada" }, ...storage } });
  const payloads: { useLlm?: boolean }[] = [];
  c.onExecute((arg) => {
    const a = arg as { files?: string[]; args?: { useLlm?: boolean }[] };
    if (a.files) return [];
    if (a.args) {
      payloads.push(a.args[0]);
      return [{ frameId: 0, result: { filled: [], fieldCount: 1, items: [], added: { experience: 0, education: 0 } } }];
    }
    return [{ frameId: 0, result: "https://boards.greenhouse.io/acme" }];
  });
  vi.resetModules();
  const bg = await import("../src/background.ts");
  return { c, bg, payloads };
}

/** Every way the extension sends to Claude: CV reading, Fill (its payload and the content script's match), a draft, the subscription check. */
async function tryEverySend(w: Awaited<ReturnType<typeof worker>>) {
  const errors: string[] = [];
  const grab = (p: Promise<unknown>) => p.then(() => errors.push("sent"), (e: Error) => errors.push(e.message));
  await grab(w.bg.importCv(CV));
  await grab(w.bg.draftAnswer(DRAFT));
  const match = (await w.c.message(MATCH, { id: w.c.api.runtime.id, url: "https://boards.greenhouse.io/acme", tab: { id: 7, url: "https://boards.greenhouse.io/acme" } as chrome.tabs.Tab, frameId: 0 })) as { ok: boolean; error?: string };
  errors.push(match.ok ? "sent" : match.error!);
  await w.bg.fillTab(7);
  return errors;
}

describe("T6: the default backend", () => {
  it("a new install starts on the API key, and the subscription stays selectable", async () => {
    chromeStub();
    vi.resetModules();
    const { loadState } = await import("../src/storage.ts");
    expect((await loadState()).backend).toBe("api");
    const html = readFileSync(join(import.meta.dirname, "../src/options/options.html"), "utf8");
    expect(html).toContain('value="subscription"');
  });

  it("an install from before keeps what it used: the subscription when no choice was stored, its stored choice otherwise", async () => {
    let w = await worker({});
    await w.bg.keepBackendOnUpdate("update");
    expect(w.c.data.backend).toBe("subscription");
    w = await worker({ backend: "api" });
    await w.bg.keepBackendOnUpdate("update");
    expect(w.c.data.backend).toBe("api");
    w = await worker({ backend: "subscription" });
    await w.bg.keepBackendOnUpdate("update");
    expect(w.c.data.backend).toBe("subscription");
  });

  it("a fresh install writes nothing, so it stays on the API key", async () => {
    const w = await worker({});
    delete w.c.data.profile;
    await w.bg.keepBackendOnUpdate("install");
    expect(w.c.data.backend).toBeUndefined();
  });
});

describe("T1: nothing goes to Claude before the candidate allows it", () => {
  for (const backend of ["api", "subscription"] as const) {
    it(`sends nothing on any path without consent (${backend})`, async () => {
      const w = await worker({ backend, apiKey: "sk-ant-x" });
      const errors = await tryEverySend(w);
      expect(errors).toEqual(Array(3).fill("Allow sending to Claude first: Settings, Connect to Claude."));
      expect(w.payloads.map((p) => p.useLlm)).toEqual([false]);
      expect((w.c.data.activity as { sent: string }[])[0].sent).toBe("Nothing (sending to Claude not allowed yet)");
      if (backend === "subscription") await expect(w.bg.testConnection()).rejects.toThrow(/Allow sending to Claude first/);
      expect(allSends()).toBe(0);
    });
  }

  it("a consent given for the other way of sending doesn't count", async () => {
    const w = await worker({ backend: "subscription", claudeConsent: { to: "api", at: 1 } });
    const errors = await tryEverySend(w);
    expect(errors.every((e) => /Allow sending to Claude first/.test(e))).toBe(true);
    expect(allSends()).toBe(0);
  });

  it("once allowed (from Settings), every path sends, to the backend chosen", async () => {
    const w = await worker({ backend: "api", apiKey: "sk-ant-x" });
    expect(await w.c.message({ type: "af:saveSettings", consent: true })).toEqual({ ok: true, data: true });
    expect(w.c.data.claudeConsent).toEqual({ to: "api", at: expect.any(Number) });
    const errors = await tryEverySend(w);
    expect(errors).toEqual(["sent", "sent", "sent"]);
    expect(w.payloads.map((p) => p.useLlm)).toEqual([true]);
    expect(llm.parseApi).toHaveBeenCalledTimes(1);
    expect(llm.draftApi).toHaveBeenCalledTimes(1);
    expect(llm.matchApi).toHaveBeenCalledTimes(1);
    expect(llm.parseSub.mock.calls.length + llm.matchSub.mock.calls.length + llm.draftSub.mock.calls.length).toBe(0);
  });

  it("a page can't give the consent, or turn the switch", async () => {
    const { refusal } = await import("../src/core/messagePolicy.ts");
    expect(refusal({ type: "af:saveSettings", consent: true }, "content")).not.toBeNull();
    expect(refusal({ type: "af:saveSettings", noClaude: false }, "content")).not.toBeNull();
  });
});

describe("T1: Don't send anything to Claude", () => {
  for (const backend of ["api", "subscription"] as const) {
    it(`blocks every path even after consent, and Fill matches locally (${backend})`, async () => {
      const w = await worker({ backend, apiKey: "sk-ant-x", claudeConsent: { to: backend, at: 1 } });
      expect(await w.c.message({ type: "af:saveSettings", noClaude: true })).toEqual({ ok: true, data: true });
      const errors = await tryEverySend(w);
      expect(errors).toEqual(Array(3).fill("Sending to Claude is off in Settings (Don't send anything to Claude)."));
      expect(w.payloads.map((p) => p.useLlm)).toEqual([false]);
      expect((w.c.data.activity as { sent: string }[])[0].sent).toBe("Nothing (sending to Claude is off)");
      if (backend === "subscription") await expect(w.bg.testConnection()).rejects.toThrow(/off/);
      expect(allSends()).toBe(0);
    });
  }
});

describe("T1: Delete all data clears the consent", () => {
  it("after delete-all, sending needs consent again", async () => {
    const w = await worker({ backend: "api", apiKey: "sk-ant-x" });
    await w.c.message({ type: "af:saveSettings", consent: true });
    await w.c.message({ type: "af:saveSettings", noClaude: true });
    await w.c.message({ type: "af:deleteAll" });
    const st = (await w.c.message({ type: "af:getState" })) as { data: { claude: string; claudeConsent: unknown; noClaude: boolean } };
    expect(st.data).toMatchObject({ claude: "ask", claudeConsent: null, noClaude: false });
    await expect(w.bg.importCv(CV)).rejects.toThrow(/Allow sending to Claude first/);
    expect(allSends()).toBe(0);
  });
});

describe("T1: the consent is asked in the extension's own pages", () => {
  function settingsState(over: Record<string, unknown>) {
    return {
      backend: "api", claude: "ask", claudeConsent: null, noClaude: false, hasApiKey: true, cvName: null, profile: null, extras: [], answers: [],
      rememberMode: "ask", neverRemember: [], gpaPolicy: "share", skillCounting: { internships: true, projects: true }, skillOverrides: [], activity: [], enabledSites: [], disabledSites: [], vault: { addresses: [], emails: [], phones: [], names: [] },
      ...over,
    };
  }
  async function settings(over: Record<string, unknown>) {
    const html = readFileSync(join(import.meta.dirname, "../src/options/options.html"), "utf8");
    document.body.innerHTML = new DOMParser().parseFromString(html, "text/html").body.innerHTML;
    vi.stubGlobal("IntersectionObserver", class { observe() {} });
    let state = settingsState(over);
    const sent: Record<string, unknown>[] = [];
    const c = chromeStub();
    c.onSend((m) => {
      const msg = m as Record<string, unknown>;
      sent.push(msg);
      if (msg.type === "af:saveSettings" && msg.consent === true) state = { ...state, claude: "allowed", claudeConsent: { at: Date.now() } as never };
      if (msg.type === "af:saveSettings" && msg.noClaude === true) state = { ...state, claude: "off", noClaude: true };
      return { ok: true, data: msg.type === "af:getState" ? structuredClone(state) : msg.type === "af:importCv" ? { firstName: "Ada" } : true };
    });
    vi.resetModules();
    await import("../src/options/options.ts");
    await vi.waitFor(() => expect(document.getElementById("consentBox")!.hidden).toBe(over.claude === "allowed" || over.claude === "off"));
    return { sent, $: (id: string) => document.getElementById(id)! };
  }

  it("Settings names what is sent and to Anthropic, and reads no CV before Allow; no window.confirm", async () => {
    const confirm = vi.spyOn(window, "confirm");
    const { sent, $ } = await settings({ backend: "api" });
    expect($("consentText").textContent).toContain("Anthropic");
    expect($("consentText").textContent).toMatch(/CV file.*profile.*saved answers.*form's questions.*page title.*1,500.*job posting/);
    // A CV chosen before the consent: Claude doesn't read it.
    const file = new File(["Ada"], "cv.txt", { type: "text/plain" });
    Object.defineProperty($("cvFile"), "files", { value: [file] });
    $("importCv").click();
    await new Promise((r) => setTimeout(r, 20));
    expect(sent.map((m) => m.type)).not.toContain("af:importCv");
    expect($("cvStatus").textContent).toMatch(/Allow sending to Claude first/);
    $("consentYes").click();
    await vi.waitFor(() => expect(sent).toContainEqual({ type: "af:saveSettings", consent: true }));
    await vi.waitFor(() => expect($("consentBox").hidden).toBe(true));
    expect($("consentDone").hidden).toBe(false);
    $("importCv").click();
    await vi.waitFor(() => expect(sent.map((m) => m.type)).toContain("af:importCv"));
    expect(confirm).not.toHaveBeenCalled();
  });

  it("with the subscription, Settings names Claude Code on this computer", async () => {
    const { $ } = await settings({ backend: "subscription" });
    expect($("consentText").textContent).toContain("Claude Code on this computer");
  });

  it("the switch sends noClaude, and the box goes away", async () => {
    const { sent, $ } = await settings({ backend: "api" });
    const sw = $("noClaude") as HTMLInputElement;
    sw.checked = true;
    sw.dispatchEvent(new Event("change"));
    await vi.waitFor(() => expect(sent).toContainEqual({ type: "af:saveSettings", noClaude: true }));
    await vi.waitFor(() => expect($("consentBox").hidden).toBe(true));
  });

  it("the popup asks too, and keeps Fill off until allowed", async () => {
    const html = readFileSync(join(import.meta.dirname, "../src/popup/popup.html"), "utf8");
    document.body.innerHTML = new DOMParser().parseFromString(html, "text/html").body.innerHTML;
    let state = { ready: true, backend: "subscription", claude: "ask", cvName: "cv.pdf", profile: { fullName: "Ada" }, enabledSites: [], disabledSites: [] };
    const sent: Record<string, unknown>[] = [];
    const c = chromeStub();
    c.onSend((m) => {
      const msg = m as Record<string, unknown>;
      sent.push(msg);
      if (msg.consent === true) state = { ...state, claude: "allowed" };
      return { ok: true, data: msg.type === "af:getState" ? structuredClone(state) : true };
    });
    vi.resetModules();
    await import("../src/popup/popup.ts");
    const $ = (id: string) => document.getElementById(id)!;
    await vi.waitFor(() => expect($("consent").hidden).toBe(false));
    expect($("consentText").textContent).toContain("Claude Code on this computer");
    expect(($("fill") as HTMLButtonElement).disabled).toBe(true);
    $("consentYes").click();
    await vi.waitFor(() => expect(($("fill") as HTMLButtonElement).disabled).toBe(false));
    expect(sent).toContainEqual({ type: "af:saveSettings", consent: true });
    expect($("consent").hidden).toBe(true);
  });
});

describe("T2, T3: install words, README and licence", () => {
  const read = (p: string) => readFileSync(join(import.meta.dirname, "..", p), "utf8");

  it("the helper's messages name both installs: --unpacked <folder> and --extension-id <id>; Settings points to the README", async () => {
    const { friendlyHostError } = await import("../src/llm/subscription.ts");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const started = friendlyHostError("could not start Claude Code");
    warn.mockRestore();
    const missing = read("src/llm/subscription.ts").match(/isn't installed for this copy[^"]*/)![0];
    for (const t of [started, missing]) {
      expect(t).toMatch(/--unpacked (<|&lt;)extension folder(>|&gt;)/);
      expect(t).toMatch(/--extension-id (<|&lt;)extension id(>|&gt;)/);
    }
    expect(read("src/options/options.html")).toContain("see the README's Install section");
  });

  it("the subscription mode is marked unofficial in Settings and the README; the API key is the recommended way", () => {
    const html = read("src/options/options.html");
    const tile = html.slice(html.indexOf('value="subscription"'), html.indexOf('value="api"'));
    expect(tile).toContain("Unofficial:");
    expect(tile).toContain("Anthropic's terms ask apps like this one to use an API key");
    expect(html.slice(html.indexOf('value="api"'))).toMatch(/<span>Recommended\./);
    const md = read("README.md");
    expect(md).toContain("**Unofficial mode.**");
    expect(md).toContain("https://code.claude.com/docs/en/legal-and-compliance");
    expect(md).toContain("https://benpfeffer-bot.github.io/application-filler/");
  });

  it("README: access per site from the popup, the release install, the API key as default, MIT", () => {
    const md = read("README.md");
    expect(md).not.toMatch(/has access to the known applicant tracking systems/);
    expect(md).toContain("The extension has no access to any website at install.");
    expect(md).toContain("## Install from a release");
    expect(md).toContain("**An Anthropic API key (default):**");
    expect(md).toContain("Licence: MIT");
    expect(read("LICENSE")).toMatch(/^MIT License\n\nCopyright \(c\) 2026 Ben Pfeffer\n/);
    expect(JSON.parse(read("package.json")).license).toBe("MIT");
  });
});
