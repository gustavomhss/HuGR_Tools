#!/usr/bin/env tsx
/**
 * Bridge reference smoke CLI
 * Usage: pnpm bridge:smoke -- --bundle cloudflare --tool cf_zone_readiness_check \
 *          --args '{"zone_id":"test"}' --bearer dev-token [--url-override http://localhost:8787/mcp]
 *
 * This is the TS reference impl. Production bridge: your-host/mcp_tools/http_proxy.py
 */

import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { callBridgedTool, BridgeError } from "./proxy.js";

function parseArgs(argv: string[]): Record<string, string | boolean> {
  const r: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") { r["help"] = true; continue; }
    if (a.startsWith("--")) {
      const k = a.slice(2), next = argv[i + 1];
      if (next && !next.startsWith("--")) { r[k] = next; i++; } else r[k] = true;
    }
  }
  return r;
}

function printUsage(): void {
  process.stdout.write(`
Bridge Reference Smoke CLI
Usage: pnpm bridge:smoke -- [options]

Required:
  --bundle <name>     Bundle name (e.g. cloudflare). Reads packages/<name>/dist/manifest.json.
  --tool <name>       Tool name (e.g. cf_zone_readiness_check).
  --args <json>       JSON args object (e.g. '{"zone_id":"abc123"}').

Optional:
  --bearer <token>    Bearer token (falls back to HUGR_BEARER env var).
  --url-override <u>  Override manifest endpoint.url (use with wrangler dev).
  --timeout <ms>      Timeout in ms (default: 30000).
  --retries <n>       Retries on 5xx/network (default: 1).
  --help, -h          Show this help.
`);
}

async function main(): Promise<void> {
  const flags = parseArgs(process.argv.slice(2));
  if (flags["help"]) { printUsage(); process.exit(0); }

  const bundle = flags["bundle"] as string | undefined;
  const toolName = flags["tool"] as string | undefined;
  const argsRaw = flags["args"] as string | undefined;
  const bearer = (flags["bearer"] as string | undefined) ?? process.env["HUGR_BEARER"];
  const urlOverride = flags["url-override"] as string | undefined;
  const timeoutMs = flags["timeout"] ? Number(flags["timeout"]) : 30_000;
  const retries = flags["retries"] ? Number(flags["retries"]) : 1;

  const errs: string[] = [];
  if (!bundle) errs.push("--bundle is required");
  if (!toolName) errs.push("--tool is required");
  if (!argsRaw) errs.push("--args is required");
  if (!bearer) errs.push("--bearer or HUGR_BEARER env var required");
  if (errs.length) { errs.forEach(e => process.stderr.write(`Error: ${e}\n`)); process.exit(1); }

  let toolArgs: unknown;
  try { toolArgs = JSON.parse(argsRaw!); }
  catch { process.stderr.write(`Error: --args must be valid JSON\n`); process.exit(1); }

  const repoRoot = join(fileURLToPath(new URL(".", import.meta.url)), "../..");
  const manifestUrl = `file://${join(repoRoot, "packages", bundle!, "dist", "manifest.json")}`;

  const fetchImpl: typeof fetch | undefined = urlOverride
    ? async (input, init) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : (input as Request).url;
        return fetch(url === "<populated at deploy time>" ? urlOverride : url, init);
      }
    : undefined;

  process.stderr.write(`[smoke] bundle=${bundle} tool=${toolName}\n`);
  if (urlOverride) process.stderr.write(`[smoke] url-override=${urlOverride}\n`);

  try {
    const result = await callBridgedTool({ manifestUrl, toolName: toolName!, args: toolArgs, bearer: bearer!, fetchImpl, timeoutMs, retries });
    process.stdout.write(result.content + "\n");
    if (result.hints?.length) process.stderr.write(`[smoke] hints: ${result.hints.join("; ")}\n`);
    process.exit(0);
  } catch (err) {
    if (err instanceof BridgeError) {
      process.stderr.write(`[smoke] BridgeError(${err.code}): ${err.message}\n`);
      process.exit(2);
    }
    process.stderr.write(`[smoke] Unexpected: ${err}\n`);
    process.exit(3);
  }
}

main();
