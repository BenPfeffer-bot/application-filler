// Builds the production extension and zips it for the Chrome Web Store:
//   npm run release   ->  release/application-filler-<version>.zip (manifest.json at the zip root)
// Refuses when the tree has uncommitted changes, so the zip is always a committed state, and zips
// only what the build made from tracked sources: copies of git-ignored public/ files (.DS_Store,
// *.local.*) are left out, and any other file it can't trace refuses the release.
// Node built-ins only (zlib for deflate and CRC-32); no zip tool or package needed.
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { crc32, deflateRawSync } from "node:zlib";

const root = new URL("..", import.meta.url).pathname;
const run = (cmd, args) => execFileSync(cmd, args, { cwd: root, encoding: "utf8" });

/** Every file under `dir`, sorted, as zip paths ("popup/popup.js"). */
function files(dir) {
  const out = [];
  const walk = (d) => {
    for (const name of readdirSync(d).sort()) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else out.push(p);
    }
  };
  walk(dir);
  return out.map((p) => ({ path: p, name: relative(dir, p).split(sep).join("/") }));
}

/** What scripts/build.mjs writes itself: the manifest, the bundles and its copies of tracked pages and styles. */
export const BUILD_OUTPUTS = [
  "manifest.json",
  "background.js",
  "content.js",
  "suggest.js",
  "frame/list.js",
  "frame/list.html",
  "popup/popup.js",
  "popup/popup.html",
  "options/options.js",
  "options/options.html",
  "ui.css",
];

/**
 * The files of the build folder `dir` that go in the package. `publicFiles` names public/'s files
 * as git sees them (paths inside public/): `tracked` ones ship, `ignored` ones are left out. A file
 * that is neither a build output nor a copy of a tracked public/ file refuses the release.
 */
export function releaseFiles(dir, publicFiles) {
  const built = new Set(BUILD_OUTPUTS);
  const tracked = new Set(publicFiles.tracked);
  const ignored = new Set(publicFiles.ignored);
  const keep = [];
  const left = [];
  const unknown = [];
  for (const f of files(dir)) {
    if (built.has(f.name) || tracked.has(f.name)) keep.push(f);
    else if (ignored.has(f.name)) left.push(f.name);
    else unknown.push(f.name);
  }
  if (unknown.length) throw new Error(`release: refused, the build holds files that come from no tracked source or build step:\n  ${unknown.join("\n  ")}`);
  const missing = BUILD_OUTPUTS.filter((n) => !keep.some((f) => f.name === n));
  if (missing.length) throw new Error(`release: refused, the build is missing ${missing.join(", ")}`);
  return { files: keep, left };
}

/** A zip archive of `list` (from `releaseFiles`; deflated entries, fixed timestamps so the same tree gives the same bytes). */
export function zipFiles(list) {
  const DOS_TIME = 0;
  const DOS_DATE = (2026 - 1980) << 9 | 1 << 5 | 1; // 2026-01-01
  const locals = [];
  const central = [];
  let offset = 0;
  for (const { path, name } of list) {
    const data = readFileSync(path);
    const packed = deflateRawSync(data, { level: 9 });
    const nameBuf = Buffer.from(name, "utf8");
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    const head = Buffer.alloc(46);
    head.writeUInt32LE(0x02014b50, 0);
    head.writeUInt16LE(0x031e, 4); // made by: Unix, 3.0
    head.writeUInt16LE(20, 6);
    head.writeUInt16LE(0x0800, 8);
    head.writeUInt16LE(8, 10);
    head.writeUInt16LE(DOS_TIME, 12);
    head.writeUInt16LE(DOS_DATE, 14);
    head.writeUInt32LE(crc, 16);
    head.writeUInt32LE(packed.length, 20);
    head.writeUInt32LE(data.length, 24);
    head.writeUInt16LE(nameBuf.length, 28);
    head.writeUInt32LE((0o100644 << 16) >>> 0, 38); // -rw-r--r--
    head.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, packed);
    central.push(head, nameBuf);
    offset += local.length + nameBuf.length + packed.length;
  }
  const dirBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(central.length / 2, 8);
  end.writeUInt16LE(central.length / 2, 10);
  end.writeUInt32LE(dirBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dirBuf, end]);
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const dirty = run("git", ["status", "--porcelain"]).trim();
  if (dirty) {
    console.error(`release: refused, the tree has uncommitted changes:\n${dirty}`);
    process.exit(1);
  }
  run(process.execPath, ["scripts/build.mjs"]); // production build into dist/, never --bench
  const out = join(root, "dist");
  const manifest = JSON.parse(readFileSync(join(out, "manifest.json"), "utf8"));
  const local = [...manifest.host_permissions, ...(manifest.optional_host_permissions ?? [])].filter((p) => /127\.0\.0\.1|localhost/.test(p));
  if (local.length) throw new Error(`release: the build asks for local hosts (${local.join(", ")}); is this a bench build?`);
  if (manifest.description.length > 132) throw new Error(`release: the manifest description is ${manifest.description.length} characters (Chrome's limit is 132)`);
  mkdirSync(join(root, "release"), { recursive: true });
  const zip = join(root, "release", `application-filler-${manifest.version}.zip`);
  // public/ as git sees it: tracked files ship; ignored ones (.DS_Store, *.local.*) never do.
  const inPublic = (args) => run("git", ["ls-files", "-z", ...args, "--", "public"]).split("\0").filter(Boolean).map((p) => p.replace(/^public\//, ""));
  const { files: list, left } = releaseFiles(out, { tracked: inPublic([]), ignored: inPublic(["--others", "--ignored", "--exclude-standard"]) });
  for (const name of left) console.error(`release: left out ${name} (git ignores public/${name})`);
  writeFileSync(zip, zipFiles(list));
  console.log(`release: ${relative(root, zip)} (${(statSync(zip).size / 1024).toFixed(0)} KB, commit ${run("git", ["rev-parse", "--short", "HEAD"]).trim()})`);
}
