// Security fix wave 2 (re-review N4): the release package holds only what the build made from
// tracked sources. Copies of git-ignored public/ files are left out; anything untraceable refuses.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");
// The module is plain JS; its exports are checked here rather than typed.
type Rel = {
  BUILD_OUTPUTS?: string[];
  releaseFiles?: (dir: string, pub: { tracked: string[]; ignored: string[] }) => { files: { name: string }[]; left: string[] };
  zipFiles?: (list: { path: string; name: string }[]) => Buffer;
};
const RELEASE = join(ROOT, "scripts/release.mjs");
const load = async () => (await import(/* @vite-ignore */ RELEASE)) as Rel;

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
function folder(names: string[]) {
  const d = mkdtempSync(join(tmpdir(), "af-rel-"));
  dirs.push(d);
  for (const n of names) {
    mkdirSync(dirname(join(d, n)), { recursive: true });
    writeFileSync(join(d, n), n.includes("local") ? "ANTHROPIC_API_KEY=sk-ant-FAKE\n" : `// ${n}\n`);
  }
  return d;
}
/** Entry names in a zip's central directory. */
function zipNames(zip: Buffer): string[] {
  const out: string[] = [];
  for (let i = zip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])); i >= 0; i = zip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), i + 4)) {
    const len = zip.readUInt16LE(i + 28);
    out.push(zip.subarray(i + 46, i + 46 + len).toString("utf8"));
  }
  return out;
}
const PUBLIC = { tracked: ["fonts/a.woff2", "icons/icon-16.png"], ignored: [".DS_Store", "icons/.DS_Store", "icons/notes.local.txt"] };

describe("the release zips only what the build made from tracked sources (N4)", () => {
  it("leaves out a stray .DS_Store and a *.local.* note that git ignores in public/", async () => {
    const rel = await load();
    expect(typeof rel.releaseFiles).toBe("function");
    const outputs = rel.BUILD_OUTPUTS!;
    const dir = folder([...outputs, ...PUBLIC.tracked, ...PUBLIC.ignored]);
    const { files, left } = rel.releaseFiles!(dir, PUBLIC);
    expect(left.sort()).toEqual([".DS_Store", "icons/.DS_Store", "icons/notes.local.txt"]);
    const names = zipNames(rel.zipFiles!(files as { path: string; name: string }[]));
    expect(names.sort()).toEqual([...outputs, ...PUBLIC.tracked].sort());
    expect(names.join(" ")).not.toMatch(/DS_Store|local/);
  });

  it("refuses when the build holds a file that comes from no tracked source or build step", async () => {
    const rel = await load();
    expect(typeof rel.releaseFiles).toBe("function");
    const dir = folder([...rel.BUILD_OUTPUTS!, ...PUBLIC.tracked, "icons/untracked-note.txt"]);
    expect(() => rel.releaseFiles!(dir, PUBLIC)).toThrow(/icons\/untracked-note\.txt/);
  });

  it("knows every file a real build makes: each is a build output or a tracked public/ file", async () => {
    const rel = await load();
    expect(typeof rel.releaseFiles).toBe("function");
    const out = folder([]);
    execFileSync(process.execPath, [join(ROOT, "scripts/build.mjs"), "--out", join(out, "ext")], { cwd: ROOT, stdio: "ignore" });
    const tracked = execFileSync("git", ["ls-files", "-z", "--", "public"], { cwd: ROOT, encoding: "utf8" }).split("\0").filter(Boolean).map((p) => p.replace(/^public\//, ""));
    const { files, left } = rel.releaseFiles!(join(out, "ext"), { tracked, ignored: [] });
    expect(left).toEqual([]);
    expect(files.map((f) => f.name)).toEqual(expect.arrayContaining(rel.BUILD_OUTPUTS!));
  }, 60_000);
});
