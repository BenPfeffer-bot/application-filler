#!/usr/bin/env node
// Stand-in for the `claude` CLI: records its arguments and stdin, answers like stream-json/json output.
import { writeFileSync } from "node:fs";
let input = "";
process.stdin.on("data", (d) => (input += d)).on("end", () => {
  writeFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify({ argv: process.argv.slice(2), input }));
  const result = { type: "result", subtype: "success", is_error: false, structured_output: { ok: true } };
  process.stdout.write(process.argv.includes("stream-json") ? `{"type":"system"}\n${JSON.stringify(result)}\n` : JSON.stringify(result));
});
