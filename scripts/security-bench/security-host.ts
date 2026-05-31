#!/usr/bin/env tsx
/**
 * scripts/security-bench/security-host.ts
 *
 * Boots an MCP kernel server tuned for adversarial security testing:
 *
 *   - corsOrigins: explicit allow-list ["https://app.hugr.dev"]
 *     (so SEC-06 can probe origin-prefix / substring bypass)
 *   - one tool with required_scope:["hugr:toolkits:provider:cloudflare"]
 *     so SEC-02 can probe scope confusion
 *   - one premium tool to validate SEC-09 tier-gating
 *   - one free tool with no required_scope to baseline
 *   - one tool whose handler echoes the parsed input back as text so
 *     SEC-03 can confirm that __proto__ pollution does not leak
 *
 * The host is intentionally minimal — only the tools the security bench
 * needs are registered; no chaos/sink/latency knobs are wired (those
 * concerns are covered by scripts/load-test/worker-host.ts).
 */

import http from "node:http";
import { Buffer } from "node:buffer";

import { applySecureTimeouts } from "../_shared/secure-http-server.js";
import { createServer } from "../../packages/kernel/src/mcp/index.js";
import { inlineJwtIdentity } from "../../packages/kernel/src/identity/index.js";
import { z } from "zod";

// ─── Tools ────────────────────────────────────────────────────────────────

// 1. Free tool — no scope/tier checks.
const freeSchema = z.object({
  domain_name: z.string().describe("Domain"),
  account_id: z.string().optional(),
}).strict();

const freeTool = {
  name: "sec_free_tool",
  description: "Free tool used by SEC-01/04/08/10 for baseline traffic.",
  schema: freeSchema,
  premium: false,
  handler: async (input: z.infer<typeof freeSchema>) => ({
    content: `ok domain=${input.domain_name} account=${input.account_id ?? "auto"}`,
    hints: [],
  }),
};

// 2. Premium tool — exercises tier gate (SEC-09).
const premiumSchema = z.object({
  domain: z.string(),
  account_id: z.string(),
}).strict();

const premiumTool = {
  name: "sec_premium_tool",
  description: "Premium tool used by SEC-09 to probe tier gating.",
  schema: premiumSchema,
  premium: true,
  handler: async () => ({ content: "premium-ok", hints: [] }),
};

// 3. Scoped tool — exercises required_scope (SEC-02).
const scopedSchema = z.object({
  domain_name: z.string(),
}).strict();

const scopedTool = {
  name: "sec_scoped_tool",
  description: "Scoped tool used by SEC-02 to probe scope confusion.",
  schema: scopedSchema,
  premium: false,
  required_scope: ["hugr:toolkits:provider:cloudflare"],
  handler: async () => ({ content: "scoped-ok", hints: [] }),
};

// 4. Echo tool — used by SEC-03 to detect prototype pollution or
//    additional-property leak. Schema is .strict() so unknown keys must
//    be rejected by the kernel before the handler runs.
const echoSchema = z.object({
  message: z.string().min(1).max(1024),
}).strict();

const echoTool = {
  name: "sec_echo_tool",
  description: "Echoes the parsed input; SEC-03 schema-bypass probe.",
  schema: echoSchema,
  premium: false,
  handler: async (input: z.infer<typeof echoSchema>) => {
    // Inspect prototype state at call time so SEC-03 can detect pollution.
    // We do NOT serialize anything dangerous — just report whether the
    // prototype currently carries a `polluted` key from __proto__ abuse.
    const polluted = (Object.prototype as Record<string, unknown>)["polluted"];
    const ownKeys = Object.keys(input).join(",");
    return {
      content: `echo:${input.message} ownKeys=${ownKeys} pollutedKey=${String(polluted)}`,
      hints: [],
    };
  },
};

const securityTools = [freeTool, premiumTool, scopedTool, echoTool];

// ─── Kernel identity ─────────────────────────────────────────────────────
const identity = inlineJwtIdentity({
  headerName: "Authorization",
  trialGating: false,
});

// ─── Two server instances ────────────────────────────────────────────────
// One with wildcard CORS (default — what most scenarios probe) and one
// with an explicit allow-list (SEC-06). Each scenario points its requests
// at whichever port matches its threat model.

const PORT_WILDCARD = parseInt(process.env["PORT"] ?? "8901", 10);
const PORT_ALLOWLIST = parseInt(process.env["PORT_ALLOWLIST"] ?? "8902", 10);
const HOST = process.env["HOST"] ?? "127.0.0.1";

const wildcardServer = createServer({
  name: "hugr-sec-wildcard",
  version: "1.0.0",
  corsOrigins: "*",
  identity,
  tools: securityTools,
  buildProvider: () => ({}),
  rateLimit: { windowMs: 60_000, maxRequests: 100_000 },
});

const allowlistServer = createServer({
  name: "hugr-sec-allowlist",
  version: "1.0.0",
  corsOrigins: ["https://app.hugr.dev"],
  identity,
  tools: securityTools,
  buildProvider: () => ({}),
  rateLimit: { windowMs: 60_000, maxRequests: 100_000 },
});

// ─── HTTP plumbing (lifted from worker-host.ts) ──────────────────────────

async function nodeReqToWebRequest(
  req: http.IncomingMessage,
  port: number,
): Promise<Request> {
  const url = `http://${HOST}:${port}${req.url ?? "/"}`;
  const headers: Record<string, string> = {};
  for (let i = 0; i < req.rawHeaders.length; i += 2) {
    const key = req.rawHeaders[i];
    const val = req.rawHeaders[i + 1];
    if (key && val) headers[key.toLowerCase()] = val;
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const body = chunks.length > 0 ? Buffer.concat(chunks) : undefined;
  return new Request(url, {
    method: req.method ?? "GET",
    headers,
    body: body && body.length > 0 ? body : undefined,
  });
}

async function webResponseToNode(
  webRes: Response,
  res: http.ServerResponse,
): Promise<void> {
  res.statusCode = webRes.status;
  webRes.headers.forEach((value, key) => res.setHeader(key, value));
  const body = await webRes.text();
  res.end(body);
}

function makeListener(server: ReturnType<typeof createServer>, port: number) {
  return async (req: http.IncomingMessage, res: http.ServerResponse) => {
    try {
      const webReq = await nodeReqToWebRequest(req, port);
      const webRes = await server.handleRequest(webReq, {});
      await webResponseToNode(webRes, res);
    } catch (err) {
      res.statusCode = 500;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32603, message: "Internal server error", detail: (err as Error).message },
      }));
    }
  };
}

const wildcardHttp = http.createServer(makeListener(wildcardServer, PORT_WILDCARD));
applySecureTimeouts(wildcardHttp);
const allowlistHttp = http.createServer(makeListener(allowlistServer, PORT_ALLOWLIST));
applySecureTimeouts(allowlistHttp);

wildcardHttp.listen(PORT_WILDCARD, HOST, () => {
  console.log(`[security-host] wildcard CORS server on http://${HOST}:${PORT_WILDCARD}`);
});
allowlistHttp.listen(PORT_ALLOWLIST, HOST, () => {
  console.log(`[security-host] allow-list CORS server on http://${HOST}:${PORT_ALLOWLIST}`);
  console.log(`[security-host] both servers listening — send SIGTERM to stop`);
});

process.on("SIGTERM", () => {
  wildcardHttp.close();
  allowlistHttp.close();
  process.exit(0);
});
