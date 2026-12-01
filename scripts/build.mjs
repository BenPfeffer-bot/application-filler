// Bundles the extension into dist/ (or dist-bench/ with --bench, which also grants
// http://127.0.0.1/* so the benchmark can inject into its local fixture pages). The bench build
// opens the in-page shadow roots for Playwright; add --closed-ui to keep production behaviour.
// --out <dir> writes somewhere else (tests build into a temporary folder).
import { build } from "esbuild";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const bench = process.argv.includes("--bench");
const outAt = process.argv.indexOf("--out");
const out = outAt > 0 ? process.argv[outAt + 1] : bench ? "dist-bench" : "dist";
rmSync(out, { recursive: true, force: true });
for (const d of ["popup", "options", "frame"]) mkdirSync(`${out}/${d}`, { recursive: true });

const common = { bundle: true, platform: "browser", target: "chrome120", logLevel: "warning", legalComments: "none", minifySyntax: true, define: { __AF_BENCH__: bench && !process.argv.includes("--closed-ui") ? "true" : "false", __AF_TEST__: "false" } };
await build({ ...common, entryPoints: ["src/background.ts"], outfile: `${out}/background.js`, format: "esm" });
await build({ ...common, entryPoints: ["src/content.ts"], outfile: `${out}/content.js`, format: "iife" });
await build({ ...common, entryPoints: ["src/suggest.ts"], outfile: `${out}/suggest.js`, format: "iife" });
await build({ ...common, entryPoints: ["src/frame/list.ts"], outfile: `${out}/frame/list.js`, format: "iife" });
await build({ ...common, entryPoints: ["src/popup/popup.ts"], outfile: `${out}/popup/popup.js`, format: "iife" });
await build({ ...common, entryPoints: ["src/options/options.ts"], outfile: `${out}/options/options.js`, format: "iife" });

cpSync("src/popup/popup.html", `${out}/popup/popup.html`);
cpSync("src/options/options.html", `${out}/options/options.html`);
cpSync("src/frame/list.html", `${out}/frame/list.html`);
cpSync("src/ui.css", `${out}/ui.css`);
cpSync("public", out, { recursive: true, filter: (src) => !src.endsWith(".svg") });

const manifest = JSON.parse(readFileSync("manifest.json", "utf8"));
if (bench) manifest.host_permissions = [...manifest.host_permissions, "http://127.0.0.1/*", "http://localhost/*"];
// Applicant tracking systems are asked for at a click in the popup, never at install (core/frames.ts).
const { ATS_HOSTS } = await import("../src/core/frames.ts");
manifest.optional_host_permissions = [...new Set([...manifest.optional_host_permissions, ...ATS_HOSTS])];
writeFileSync(`${out}/manifest.json`, JSON.stringify(manifest, null, 2));
console.error(`built ${out}/`);
