/**
 * A small in-memory `chrome` for loading the service worker and the popup in jsdom: storage,
 * permissions, scripting and runtime, each recording its calls.
 */
import { vi } from "vitest";

export function chromeStub(opts: { storage?: Record<string, unknown>; granted?: string[]; manifest?: Record<string, unknown> } = {}) {
  const data: Record<string, unknown> = structuredClone(opts.storage ?? {});
  const session: Record<string, unknown> = { draft: 1 };
  let granted = [...(opts.granted ?? [])];
  const calls = {
    accessLevel: [] as unknown[],
    requested: [] as string[][],
    removed: [] as string[][],
    registered: [] as chrome.scripting.RegisteredContentScript[][],
    unregistered: 0,
    executed: [] as unknown[],
    sent: [] as unknown[],
  };
  const listeners: Record<string, Array<(...a: unknown[]) => unknown>> = {};
  const event = (name: string) => ({ addListener: (fn: (...a: unknown[]) => unknown) => (listeners[name] ??= []).push(fn) });
  let scripts: chrome.scripting.RegisteredContentScript[] = [];
  let execute: (arg: unknown) => unknown = () => [];
  let reply: (m: unknown) => unknown = () => ({ ok: true, data: true });
  const api = {
    storage: {
      local: {
        async get(keys: string[] | string) {
          return structuredClone(Object.fromEntries([keys].flat().filter((k) => k in data).map((k) => [k, data[k]])));
        },
        async set(patch: Record<string, unknown>) {
          Object.assign(data, structuredClone(patch));
        },
        async remove(key: string) {
          delete data[key];
        },
        async clear() {
          for (const k of Object.keys(data)) delete data[k];
        },
        async setAccessLevel(o: unknown) {
          calls.accessLevel.push(o);
        },
      },
      session: {
        async clear() {
          for (const k of Object.keys(session)) delete session[k];
        },
      },
    },
    permissions: {
      async getAll() {
        return { origins: [...granted], permissions: [] };
      },
      async contains(o: { origins: string[] }) {
        return o.origins.every((x) => granted.includes(x));
      },
      async request(o: { origins: string[] }) {
        calls.requested.push(o.origins);
        granted = [...new Set([...granted, ...o.origins])];
        return true;
      },
      async remove(o: { origins: string[] }) {
        calls.removed.push(o.origins);
        granted = granted.filter((x) => !o.origins.includes(x));
        return true;
      },
      onAdded: event("permissions.onAdded"),
      onRemoved: event("permissions.onRemoved"),
    },
    scripting: {
      async getRegisteredContentScripts(f?: { ids?: string[] }) {
        return scripts.filter((s) => !f?.ids || f.ids.includes(s.id));
      },
      async registerContentScripts(s: chrome.scripting.RegisteredContentScript[]) {
        calls.registered.push(structuredClone(s));
        scripts = [...scripts, ...s];
      },
      async unregisterContentScripts(f?: { ids?: string[] }) {
        calls.unregistered++;
        scripts = f?.ids ? scripts.filter((s) => !f.ids!.includes(s.id)) : [];
      },
      async executeScript(arg: unknown) {
        calls.executed.push(arg);
        return execute(arg);
      },
    },
    runtime: {
      id: "abcdefghijklmnopabcdefghijklmnop",
      getURL: (p: string) => `chrome-extension://abcdefghijklmnopabcdefghijklmnop/${p}`,
      getManifest: () => opts.manifest ?? { host_permissions: ["https://api.anthropic.com/*"] },
      onMessage: event("runtime.onMessage"),
      onInstalled: event("runtime.onInstalled"),
      onStartup: event("runtime.onStartup"),
      async sendMessage(m: unknown) {
        calls.sent.push(m);
        return reply(m);
      },
      openOptionsPage() {},
    },
    tabs: {
      async query() {
        return [{ id: 7, url: "https://boards.greenhouse.io/acme/jobs/1" }];
      },
      async create() {},
    },
  };
  vi.stubGlobal("chrome", api);
  return {
    api,
    data,
    session,
    calls,
    granted: () => granted,
    scripts: () => scripts,
    onExecute(fn: (arg: unknown) => unknown) {
      execute = fn;
    },
    /** What runtime.sendMessage answers (popup and Settings talking to the worker). */
    onSend(fn: (m: unknown) => unknown) {
      reply = fn;
    },
    /** Sends a message as Settings would and returns the reply. */
    message(msg: unknown, sender: Partial<chrome.runtime.MessageSender> = { id: api.runtime.id, url: api.runtime.getURL("options/options.html") }) {
      return new Promise((resolve) => {
        for (const fn of listeners["runtime.onMessage"] ?? []) fn(msg, sender, resolve);
      });
    },
  };
}
