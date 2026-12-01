import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { normalizeQuestion, type Answer } from "../src/core/answers.ts";
import { answerKey } from "../src/core/eligibility.ts";

const US = "Are you authorized to work in the US?";
const UK = "Are you authorized to work in the UK?";
const old = (question: string, p: Partial<Answer> = {}): Answer => ({ question, key: normalizeQuestion(question), answer: "Yes", source: "learned", lastUsed: 1, count: 1, ...p });

/** chrome.storage.local in memory. `pause(n)` holds the reply to the n-th get until the returned function is called. */
function fakeStorage(initial: Record<string, unknown>) {
  const data = structuredClone(initial);
  const sets: Record<string, unknown>[] = [];
  const held = new Map<number, Promise<void>>();
  let gets = 0;
  const area = {
    async get(keys: string[]) {
      const n = ++gets;
      const snapshot = structuredClone(Object.fromEntries(keys.filter((k) => k in data).map((k) => [k, data[k]])));
      await held.get(n);
      return snapshot;
    },
    async set(patch: Record<string, unknown>) {
      sets.push(structuredClone(patch));
      Object.assign(data, structuredClone(patch));
    },
    async remove(key: string) {
      delete data[key];
    },
  };
  vi.stubGlobal("chrome", { storage: { local: area } });
  return {
    data,
    sets,
    answers: () => data.answers as Answer[],
    gets: () => gets,
    pause(n: number) {
      let resume!: () => void;
      held.set(n, new Promise<void>((r) => (resume = r)));
      return resume;
    },
  };
}

/** A fresh copy of the module: its own in-memory state, like another extension page. */
async function context() {
  vi.resetModules();
  return import("../src/storage.ts");
}

/** navigator.locks shared by every context, as in the browser. */
function fakeLocks() {
  let tail: Promise<unknown> = Promise.resolve();
  const request = (_name: string, fn: () => Promise<unknown>) => {
    const run = tail.then(fn, fn);
    tail = run.catch(() => undefined);
    return run;
  };
  Object.defineProperty(navigator, "locks", { value: { request }, configurable: true });
}

beforeEach(() => vi.resetModules());
afterEach(() => {
  vi.unstubAllGlobals();
  delete (navigator as unknown as Record<string, unknown>).locks;
});

describe("upgrading stored answers", () => {
  it("migrates once and writes both keys together", async () => {
    const s = fakeStorage({ answers: [old(US, { count: 2 }), old("Notice period")] });
    const { loadState } = await context();
    const state = await loadState();
    expect(state.answersVersion).toBe(2);
    expect(state.answers.map((a) => [a.key, Boolean(a.needsConfirm)])).toEqual([[answerKey(US), true], [normalizeQuestion("Notice period"), false]]);
    expect(s.sets).toEqual([{ answers: state.answers, answersVersion: 2 }]);
    expect(await loadState()).toEqual(state);
    expect(s.sets).toHaveLength(1);
  });

  it("does not flag an answer learned twice or confirmed after the upgrade", async () => {
    const answers = [old(US, { key: answerKey(US), count: 5 }), old(UK, { key: answerKey(UK), source: "saved" })];
    const s = fakeStorage({ answers, answersVersion: 2 });
    expect((await (await context()).loadState()).answers).toEqual(answers);
    expect(s.sets).toEqual([]);
  });

  it("starts a fresh profile on the current version", async () => {
    const s = fakeStorage({});
    expect(await (await context()).loadState()).toMatchObject({ answers: [], answersVersion: 2 });
    expect(s.data).toMatchObject({ answers: [], answersVersion: 2 });
  });

  it("turns v0.1 extras into saved answers", async () => {
    const s = fakeStorage({ extras: [{ label: US, value: "No" }] });
    const { answers } = await (await context()).loadState();
    expect(answers).toMatchObject([{ question: US, key: answerKey(US), answer: "No", source: "saved" }]);
    expect(answers[0].needsConfirm).toBeUndefined();
    expect(s.data).toMatchObject({ answers, answersVersion: 2 });
    expect("extras" in s.data).toBe(false);
  });

  it("keeps an answer saved between the read and the write", async () => {
    const s = fakeStorage({ answers: [old(US)] });
    const resume = s.pause(1);
    const loading = (await context()).loadState();
    await vi.waitFor(() => expect(s.gets()).toBe(1));
    s.data.answers = [...s.answers(), old(UK, { count: 2 })];
    resume();
    const state = await loading;
    expect(state.answers.map((a) => a.question)).toEqual([US, UK]);
    expect(s.answers()).toEqual(state.answers);
    expect(s.answers()[1].needsConfirm).toBe(true);
  });

  it("does nothing when another context upgraded, confirmed and learned in the meantime", async () => {
    const s = fakeStorage({ answers: [old(US, { count: 2 })] });
    const resume = s.pause(1);
    const slow = (await context()).loadState();
    await vi.waitFor(() => expect(s.gets()).toBe(1));
    const other = await context();
    expect((await other.loadState()).answers[0].needsConfirm).toBe(true);
    const after = [old(US, { key: answerKey(US), source: "saved" }), old(UK, { key: answerKey(UK), count: 3 })];
    await other.saveState({ answers: after });
    resume();
    expect((await slow).answers).toEqual(after);
    expect(s.answers()).toEqual(after);
  });

  it("holds other contexts back while it upgrades, so what they learn next is kept", async () => {
    fakeLocks();
    const s = fakeStorage({ answers: [old(US)] });
    const resume = s.pause(2); // between the second read and the write
    const slow = (await context()).loadState();
    await vi.waitFor(() => expect(s.gets()).toBe(2));
    const other = await context();
    const learning = other.loadState().then((st) => other.saveState({ answers: [...st.answers, old(UK, { key: answerKey(UK) })] }));
    await new Promise((r) => setTimeout(r, 20));
    resume();
    await Promise.all([slow, learning]);
    expect(s.answers().map((a) => a.question)).toEqual([US, UK]);
  });

  it("upgrades once when one context loads twice at the same time", async () => {
    const s = fakeStorage({ answers: [old(US, { count: 2 })] });
    const { loadState } = await context();
    const [a, b] = await Promise.all([loadState(), loadState()]);
    expect(a).toEqual(b);
    expect(s.sets).toHaveLength(1);
  });
});
