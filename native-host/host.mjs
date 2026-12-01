// Chrome native messaging host: lets the extension use the Claude subscription of the person
// logged in to Claude Code on this computer, by running the `claude` CLI in print mode.
//
// Protocol: Chrome writes one message (4-byte little-endian length + UTF-8 JSON) to stdin and
// reads one reply in the same framing from stdout.
//
// Request:  { kind: "ping" }
//           { kind: "complete", model, effort, system, prompt, schema, file?: { name, base64 } }
// Reply:    { ok: true, data } | { ok: false, error }
//
// The CLI runs with every tool disabled (an attached PDF CV is sent inside the message as a
// document block), with no MCP servers and no user settings, and with ANTHROPIC_API_KEY
// removed from its environment so it authenticates with the subscription login, not API credits.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CLAUDE = process.env.AF_CLAUDE_BIN || "claude";
const CACHE = process.env.AF_HOST_CACHE || ""; // set by the benchmark only
const TIMEOUT_MS = 180_000;
/** Largest request accepted. A CV and a prompt fit well within it; anything bigger is refused before Claude runs. */
const MAX_REQUEST = 4 * 1024 * 1024;

function readMessage() {
  return new Promise((resolve, reject) => {
    const chunks = [];
    process.stdin.on("data", (c) => {
      chunks.push(c);
      const buf = Buffer.concat(chunks);
      if (buf.length >= 4) {
        const len = buf.readUInt32LE(0);
        if (len > MAX_REQUEST) return reject(new Error(`request too large (${(len / 1024 / 1024).toFixed(1)} MB; the helper accepts up to 4 MB)`));
        if (buf.length >= 4 + len) resolve(JSON.parse(buf.subarray(4, 4 + len).toString("utf8")));
      }
    });
    process.stdin.on("end", () => reject(new Error("stdin closed before a full message arrived")));
  });
}

function writeMessage(obj) {
  const body = Buffer.from(JSON.stringify(obj), "utf8");
  const head = Buffer.alloc(4);
  head.writeUInt32LE(body.length, 0);
  process.stdout.write(Buffer.concat([head, body]));
}

function runClaude(args, cwd, input = "") {
  return new Promise((resolve, reject) => {
    const env = { ...process.env };
    delete env.ANTHROPIC_API_KEY; // force subscription (OAuth) auth
    delete env.ANTHROPIC_AUTH_TOKEN;
    const child = spawn(CLAUDE, args, { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
    child.stdin.end(input); // the prompt goes on stdin: variadic flags like --tools would swallow a trailing argument
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    const timer = setTimeout(() => child.kill("SIGTERM"), TIMEOUT_MS);
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(new Error(`could not start Claude Code (${CLAUDE}): ${e.message}`));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0 && !out.trim()) return reject(new Error(`claude exited ${code}: ${err.trim().slice(0, 500)}`));
      resolve(out);
    });
  });
}

async function complete(req) {
  const fileHash = req.file ? createHash("sha256").update(req.file.base64).digest("hex") : "";
  const key = createHash("sha256")
    .update(JSON.stringify([req.model, req.effort, req.system, req.prompt, req.schema, fileHash]))
    .digest("hex")
    .slice(0, 32);
  const cacheFile = CACHE ? join(CACHE, `${key}.json`) : "";
  if (cacheFile && existsSync(cacheFile)) return JSON.parse(readFileSync(cacheFile, "utf8"));

  // Claude Code runs with NO tools: the CV (a PDF) goes inside the message as a document block,
  // so nothing in a CV or a page can make it read, write or run anything on this computer.
  const dir = mkdtempSync(join(tmpdir(), "af-claude-"));
  try {
    const args = [
      "-p",
      "--setting-sources", "",
      "--strict-mcp-config",
      "--no-session-persistence",
      "--tools", "",
      "--model", req.model,
      "--system-prompt", req.system,
      "--json-schema", JSON.stringify({ ...req.schema, $schema: undefined }), // CLI validator rejects the draft-2020 URL
    ];
    if (req.effort) args.push("--effort", req.effort);
    let input = req.prompt;
    if (req.file) {
      const bytes = Buffer.from(req.file.base64, "base64");
      const isPdf = bytes.subarray(0, 5).toString("latin1") === "%PDF-";
      const content = isPdf
        ? [{ type: "document", source: { type: "base64", media_type: "application/pdf", data: req.file.base64 } }, { type: "text", text: req.prompt }]
        : [{ type: "text", text: `<cv>\n${bytes.toString("utf8")}\n</cv>\n\n${req.prompt}` }];
      args.push("--input-format", "stream-json", "--output-format", "stream-json", "--verbose");
      input = JSON.stringify({ type: "user", message: { role: "user", content } }) + "\n";
    } else {
      args.push("--output-format", "json");
    }
    const raw = await runClaude(args, dir, input);
    let res;
    try {
      // stream-json prints one JSON object per line; the last "result" line holds the answer.
      res = req.file
        ? raw.trim().split("\n").map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((m) => m?.type === "result").pop()
        : JSON.parse(raw);
      if (!res) throw new Error("no result");
    } catch {
      throw new Error(`unexpected output from claude: ${raw.slice(0, 300)}`);
    }
    if (res.is_error || res.subtype !== "success") throw new Error(`Claude Code: ${String(res.result ?? res.subtype).slice(0, 500)}`);
    const data = res.structured_output ?? JSON.parse(res.result);
    if (cacheFile) {
      mkdirSync(CACHE, { recursive: true });
      writeFileSync(cacheFile, JSON.stringify(data));
    }
    return data;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function main() {
  let reply;
  try {
    const req = await readMessage();
    if (req.kind === "ping") {
      const version = (await runClaude(["--version"], tmpdir())).trim();
      reply = { ok: true, data: { version } };
    } else if (req.kind === "complete") {
      reply = { ok: true, data: await complete(req) };
    } else {
      reply = { ok: false, error: `unknown request kind: ${req.kind}` };
    }
  } catch (e) {
    reply = { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  writeMessage(reply);
  process.exit(0);
}

main();
