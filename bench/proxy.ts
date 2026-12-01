// Caching proxy in front of api.anthropic.com. The real API key lives only here (from the
// ANTHROPIC_API_KEY env var); the extension under test talks to this proxy with a dummy key.
// Identical request bodies are answered from bench/.cache, so unchanged code costs nothing and
// scores identically.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

const CACHE = new URL("./.cache/", import.meta.url).pathname;

export interface ProxyStats {
  hits: number;
  misses: number;
  errors: number;
  inputTokens: number;
  outputTokens: number;
}

export async function startProxy(): Promise<{ url: string; server: Server; stats: ProxyStats }> {
  mkdirSync(CACHE, { recursive: true });
  const stats: ProxyStats = { hits: 0, misses: 0, errors: 0, inputTokens: 0, outputTokens: 0 };
  const key = process.env.ANTHROPIC_API_KEY;

  const server = createServer(async (req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Headers", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    if (req.method === "OPTIONS") return void res.writeHead(204).end();

    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = Buffer.concat(chunks).toString("utf8");
    const beta = String(req.headers["anthropic-beta"] ?? "");
    const hash = createHash("sha256").update(`${req.method} ${req.url}\n${beta}\n${body}`).digest("hex").slice(0, 32);
    const file = `${CACHE}${hash}.json`;

    if (existsSync(file)) {
      stats.hits++;
      const cached = JSON.parse(readFileSync(file, "utf8")) as { status: number; body: string };
      res.writeHead(cached.status, { "content-type": "application/json" });
      return void res.end(cached.body);
    }
    if (!key) {
      stats.errors++;
      res.writeHead(401, { "content-type": "application/json" });
      return void res.end(JSON.stringify({ type: "error", error: { type: "authentication_error", message: "bench proxy: ANTHROPIC_API_KEY is not set and the request is not cached" } }));
    }
    stats.misses++;
    const headers: Record<string, string> = {
      "content-type": "application/json",
      "x-api-key": key,
      "anthropic-version": String(req.headers["anthropic-version"] ?? "2023-06-01"),
    };
    if (beta) headers["anthropic-beta"] = beta;
    try {
      const upstream = await fetch(`https://api.anthropic.com${req.url}`, { method: req.method, headers, body: body || undefined });
      const text = await upstream.text();
      if (upstream.ok) {
        writeFileSync(file, JSON.stringify({ status: upstream.status, body: text }));
        try {
          const usage = (JSON.parse(text) as { usage?: { input_tokens?: number; output_tokens?: number } }).usage;
          stats.inputTokens += usage?.input_tokens ?? 0;
          stats.outputTokens += usage?.output_tokens ?? 0;
        } catch {}
      } else stats.errors++;
      const passthrough: Record<string, string> = { "content-type": "application/json" };
      const retryAfter = upstream.headers.get("retry-after");
      if (retryAfter) passthrough["retry-after"] = retryAfter;
      res.writeHead(upstream.status, passthrough);
      res.end(text);
    } catch (e) {
      stats.errors++;
      res.writeHead(502, { "content-type": "application/json" });
      res.end(JSON.stringify({ type: "error", error: { type: "api_error", message: String(e) } }));
    }
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, server, stats };
}
