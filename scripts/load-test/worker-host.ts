#!/usr/bin/env tsx
/**
 * scripts/load-test/worker-host.ts
 *
 * Minimal Node HTTP server that boots a real @hugr/kernel MCP server with
 * 3 representative mock tools — enough to exercise the full kernel lifecycle
 * (CORS → identity → rate-limit → Zod parse → buildProvider → handler →
 * audit) without importing the cloudflare workspace package (which requires
 * installed pnpm workspace links not present in the worktree).
 *
 * Mock tools are structurally identical to real cloudflare tools; only the
 * HTTP calls to the Cloudflare API are replaced with instant fixture returns.
 *
 * Auth fixture token: base64-encoded inline JWT payload.
 *   Bearer <PRO_USER_TOKEN>  — decoded to plan:"pro", scopes:["hugr:tools"]
 *
 * Usage:
 *   tsx scripts/load-test/worker-host.ts
 *   # or started automatically by runner.ts
 *
 * Env vars:
 *   PORT  — listen port (default: 8787)
 *   HOST  — listen host (default: 127.0.0.1)
 */

import http from "node:http";
import { Buffer } from "node:buffer";

// ─── Kernel imports (relative — no workspace resolution needed) ────────────
// These relative imports work from the worktree root without pnpm install.
// zod resolves from packages/kernel/node_modules/zod (installed in that package).

import { createServer } from "../../packages/kernel/src/mcp/index.js";
import { inlineJwtIdentity } from "../../packages/kernel/src/identity/index.js";
import { z } from "zod";

// ─── Auth fixture ──────────────────────────────────────────────────────────

/**
 * Generates a base64-encoded inline JWT payload.
 * inlineJwtIdentity decodes: atob(key) → JSON({ sub, plan, scopes })
 */
export function makeToken(userId: string, plan: "free" | "pro" = "pro"): string {
  const payload = JSON.stringify({
    sub: userId,
    plan,
    scopes: ["hugr:tools"],
    trial_expires_at: null,
  });
  return Buffer.from(payload).toString("base64");
}

export const PRO_USER_TOKEN = makeToken("loadtest-pro-user", "pro");
export const FREE_USER_TOKEN = makeToken("loadtest-free-user", "free");
export const SINGLE_USER_TOKEN = makeToken("single-user-fixed-id", "pro");

// ─── Mock provider type ────────────────────────────────────────────────────

interface MockProvider {
  get(path: string): Promise<{ success: boolean; result: unknown[]; errors: unknown[]; messages: unknown[] }>;
}

// ─── Mock tools (3 representative tools) ──────────────────────────────────
// Each tool exercises a different schema shape and response size.

/**
 * Tool 1: cf_zone_readiness_check (free tier)
 * Exercises: required string param, optional string param, array response
 */
const zoneReadinessSchema = z.object({
  domain_name: z.string().describe("Domain name to check (e.g. example.com)"),
  account_id: z.string().optional().describe("Cloudflare account ID to scope the lookup"),
  required_records: z.array(z.object({ type: z.string(), name: z.string() })).optional()
    .describe("Required DNS records checklist"),
}).strict();

type ZoneReadinessInput = z.infer<typeof zoneReadinessSchema>;

const zoneReadinessTool = {
  name: "cf_zone_readiness_check",
  description: "Validates zone onboarding readiness: activation status, SSL mode, required DNS records, and security settings.",
  schema: zoneReadinessSchema,
  premium: false,
  handler: async (input: ZoneReadinessInput, ctx: { provider: MockProvider }) => {
    // Simulate async provider call to exercise the full dispatch path
    const zones = await ctx.provider.get(`/zones?name=${input.domain_name}`);
    const zone = (zones.result as Array<{ id: string; name: string; status: string }> )[0] ?? {
      id: "zone-mock-001",
      name: input.domain_name,
      status: "active",
    };
    return {
      content: [
        `## Zone Activation Status`,
        `Domain: ${zone.name}`,
        `Status: ${zone.status}`,
        `Zone ID: ${zone.id}`,
        `Account: ${input.account_id ?? "auto-detected"}`,
        ``,
        `## Readiness Summary`,
        `Zone Active: PASS`,
        `Records Complete: PASS`,
        `DNSSEC Active: PASS`,
        `Overall: READY`,
      ].join("\n"),
      hints: [
        "Zone status values: active=operational, pending=awaiting nameserver delegation.",
      ],
    };
  },
};

/**
 * Tool 2: cf_alert_policy_audit (free tier)
 * Exercises: all-optional params, account-level multi-call, richer output
 */
const alertPolicySchema = z.object({
  account_ids: z.array(z.string()).optional()
    .describe("Account IDs to audit; all accounts if omitted"),
  alert_type_filter: z.array(z.string()).optional()
    .describe("Alert types to check coverage for"),
  destination_type: z.string().optional().default("all")
    .describe("Filter destinations: webhook, pagerduty, or all"),
  history_days: z.number().optional().default(30)
    .describe("Days of delivery history to analyze (1–90)"),
}).strict();

type AlertPolicyInput = z.infer<typeof alertPolicySchema>;

const alertPolicyTool = {
  name: "cf_alert_policy_audit",
  description: "Audits alert notification policies across accounts: coverage, broken destinations, silent failures.",
  schema: alertPolicySchema,
  premium: false,
  handler: async (input: AlertPolicyInput, ctx: { provider: MockProvider }) => {
    const accounts = await ctx.provider.get("/accounts");
    const accountCount = (accounts.result as unknown[]).length;
    return {
      content: [
        `Audited ${accountCount} account(s). Destination type: ${input.destination_type ?? "all"}. History: ${input.history_days ?? 30} days.`,
        ``,
        `## Alert Coverage Matrix`,
        `Account,Alert Type,Coverage Status,Active Destinations,Issues`,
        `LoadTest Corp,dos_attack_l7,ACTIVE,1,0`,
        ``,
        `## Broken Destinations`,
        `(no broken destinations)`,
        ``,
        `## Silent Failures`,
        `(no silent failures)`,
        ``,
        `## Remediation Plan`,
        `(no remediation items)`,
      ].join("\n"),
      hints: [
        "Coverage statuses: ACTIVE, BROKEN, SILENT, UNCOVERED.",
      ],
    };
  },
};

/**
 * Tool 3: cf_dns_incident_triage (premium)
 * Exercises: premium gate, required + optional params, mixed defaults
 */
const dnsIncidentSchema = z.object({
  domain: z.string().describe("Affected domain name (e.g. example.com)"),
  account_id: z.string().describe("Cloudflare account ID"),
  incident_type: z.string().optional().default("resolution_failure")
    .describe("Incident type: resolution_failure, sync_failure, or degradation"),
  record_types: z.array(z.string()).optional().default(["A", "AAAA", "MX"])
    .describe("DNS record types to verify"),
}).strict();

type DnsIncidentInput = z.infer<typeof dnsIncidentSchema>;

const dnsIncidentTool = {
  name: "cf_dns_incident_triage",
  description: "Triages DNS incidents: resolution failures, sync issues, and degradation across zones and DNS firewall clusters.",
  schema: dnsIncidentSchema,
  premium: true, // exercises premium gate — pro users can call, free users get 403
  handler: async (input: DnsIncidentInput, ctx: { provider: MockProvider }) => {
    const records = await ctx.provider.get(`/zones/zone-mock-001/dns_records?type=${(input.record_types ?? ["A"]).join(",")}`);
    const recordCount = (records.result as unknown[]).length;
    return {
      content: [
        `## DNS Incident Triage: ${input.domain}`,
        `Incident Type: ${input.incident_type ?? "resolution_failure"}`,
        `Account: ${input.account_id}`,
        `Records Checked: ${(input.record_types ?? ["A", "AAAA", "MX"]).join(", ")}`,
        `Records Found: ${recordCount}`,
        ``,
        `## Status`,
        `Zone: ACTIVE`,
        `DNS Firewall: NOT_CONFIGURED`,
        `Overall: OPERATIONAL`,
      ].join("\n"),
      hints: [
        "Resolution failure means the zone's DNS records may not be propagated.",
        "Check Cloudflare status at https://cloudflarestatus.com if widespread.",
      ],
    };
  },
};

// ─── Mock provider factory ─────────────────────────────────────────────────

// ─── S19 — chaos provider ────────────────────────────────────────────────
let chaosCounter = 0;
function buildChaosProvider(): MockProvider {
  return {
    async get(_path: string) {
      const n = chaosCounter++ % 5;
      if (n === 0) {
        // Mode 0: simulate timeout (sleep > API_CALL_TIMEOUT_MS then throw)
        await new Promise((r) => setTimeout(r, Math.max(50, Math.min(200, API_CALL_TIMEOUT_MS + 1))));
        throw Object.assign(new Error("Provider call timed out"), { code: "ETIMEDOUT" });
      }
      if (n === 1) {
        // Mode 1: ECONNRESET-style
        throw Object.assign(new Error("socket hang up"), { code: "ECONNRESET" });
      }
      if (n === 2) {
        // Mode 2: upstream 500
        throw Object.assign(new Error("HTTP 500 from upstream"), { status: 500 });
      }
      if (n === 3) {
        // Mode 3: malformed JSON — returns a string instead of envelope
        return JSON.parse("{notjson");
      }
      // Mode 4: partial / truncated — missing `result`
      return { success: true, errors: [], messages: [] } as any;
    },
  };
}

function buildMockProvider(): MockProvider {
  function mockEnvelope(result: unknown[]) {
    return Promise.resolve({
      success: true,
      errors: [],
      messages: [],
      result,
      result_info: { total_count: result.length, count: result.length },
    });
  }

  return {
    get(path: string) {
      if (path.includes("/zones") && !path.includes("/dns_records")) {
        return mockEnvelope([{
          id: "zone-mock-001",
          name: "loadtest.example.com",
          status: "active",
          paused: false,
          name_servers: ["ns1.cloudflare.com"],
          account: { id: "acct-001", name: "LoadTest Corp" },
          plan: { name: "Pro" },
          created_on: "2024-01-01T00:00:00Z",
        }]);
      }
      if (path.includes("/dns_records")) {
        return mockEnvelope([
          { id: "rec-001", type: "A", name: "loadtest.example.com", content: "1.2.3.4", ttl: 1, proxied: true },
          { id: "rec-002", type: "MX", name: "loadtest.example.com", content: "mail.loadtest.example.com", ttl: 300, proxied: false },
        ]);
      }
      if (path.includes("/accounts")) {
        return mockEnvelope([{ id: "acct-001", name: "LoadTest Corp" }]);
      }
      // Default: empty list
      return mockEnvelope([]);
    },
  };
}

// ─── Kernel server setup ───────────────────────────────────────────────────

const identity = inlineJwtIdentity({
  headerName: "Authorization",
  trialGating: false, // skip trial-gating in load tests
});

const loadTestTools: any[] = [zoneReadinessTool, alertPolicyTool, dnsIncidentTool];

// Rate-limit and adversarial toggles are env-driven so individual scenarios
// (see scripts/load-test/scenarios/) can boot a fresh kernel with the exact
// policy they need without forking this file.
const RL_MAX = parseInt(process.env["RL_MAX"] ?? "100000", 10);
const RL_WINDOW_MS = parseInt(process.env["RL_WINDOW_MS"] ?? "60000", 10);
// When set, the dispatch chain wires a metrics sink that sleeps SINK_DELAY_MS
// per record call — exposes whether sinks block tool dispatch (S7).
const SINK_DELAY_MS = parseInt(process.env["SINK_DELAY_MS"] ?? "0", 10);
// When set, ERROR_RATE_PCT (0-100) fraction of tools/call handler invocations
// throw a ToolExecutionError to exercise the error path (S8).
const ERROR_RATE_PCT = parseInt(process.env["ERROR_RATE_PCT"] ?? "0", 10);
// When PATHOLOGICAL_SCHEMA is "1", we register an additional tool whose Zod
// schema is deeply nested with discriminated unions and refinements (S5).
const PATHOLOGICAL_SCHEMA = process.env["PATHOLOGICAL_SCHEMA"] === "1";
// BENCH-EVIL-2 knobs ----------------------------------------------------------
// MANY_TOOLS: register N synthetic tools each with a moderate-complexity
// schema. Validates W11-SCHEMA-CACHE at scale (S12).
const MANY_TOOLS = parseInt(process.env["MANY_TOOLS"] ?? "0", 10);
// PROVIDER_CHAOS: when "1", buildProvider returns a chaos provider where
// each get() call fails in one of 5 modes (S19).
const PROVIDER_CHAOS = process.env["PROVIDER_CHAOS"] === "1";
// PROVIDER_LATENCY_MS: per-call sleep in mock provider (general slowdown).
const PROVIDER_LATENCY_MS = parseInt(process.env["PROVIDER_LATENCY_MS"] ?? "0", 10);
// MAX_PAGES_TOOL: when "1", register an aggregator tool that paginates up
// to HUGR_MAX_PAGES pages × 50 items each (S18).
const MAX_PAGES_TOOL = process.env["MAX_PAGES_TOOL"] === "1";
const MAX_PAGES = parseInt(process.env["HUGR_MAX_PAGES"] ?? "20", 10);
// VARIABLE_BODY_TOOL: when "1", register a tool that returns a response of
// configurable size to profile JSON.stringify cost (S17).
const VARIABLE_BODY_TOOL = process.env["VARIABLE_BODY_TOOL"] === "1";
// API_CALL_TIMEOUT_MS: provider chaos uses this as "timeout" threshold (>20% of
// chaos calls will sleep past this then throw to simulate the kernel's
// API_CALL_TIMEOUT_MS guard from the calling site).
const API_CALL_TIMEOUT_MS = parseInt(process.env["API_CALL_TIMEOUT_MS"] ?? "30000", 10);

// Optionally wire an artificial-latency metrics sink for S7.
const slowMetricsSink = SINK_DELAY_MS > 0
  ? {
      inc: async () => { await new Promise((r) => setTimeout(r, SINK_DELAY_MS)); },
      observe: async () => { await new Promise((r) => setTimeout(r, SINK_DELAY_MS)); },
    }
  : undefined;

// Optionally inject a tool that always throws — toggled via ERROR_RATE_PCT (S8).
// We achieve a configurable error rate by wrapping the existing zoneReadinessTool's
// handler so 50 % of calls throw without needing a new tool name.
const zoneReadinessOriginalHandler = zoneReadinessTool.handler;
if (ERROR_RATE_PCT > 0) {
  let invocation = 0;
  zoneReadinessTool.handler = async (input: ZoneReadinessInput, ctx: { provider: MockProvider }) => {
    invocation++;
    // Deterministic alternation — keeps measurements stable.
    if (invocation % 100 < ERROR_RATE_PCT) {
      throw new (await import("../../packages/kernel/src/formatter/errors.js")).ToolExecutionError(
        "internal_error",
        "Simulated handler failure (S8).",
        "Adversarial benchmark — half the calls throw on purpose.",
      );
    }
    return zoneReadinessOriginalHandler(input, ctx);
  };
}

// Build the pathological zod schema for S5 if requested.
let pathologicalTool: any = null;
if (PATHOLOGICAL_SCHEMA) {
  // 10-level nested discriminated union with refinements on each level.
  const leaf = z.object({ k: z.string().min(1).max(64), v: z.number().int().min(0) }).strict();
  let nested: any = leaf;
  for (let i = 0; i < 10; i++) {
    const branchA = z.object({
      kind: z.literal(`a${i}`),
      payload: nested,
      tags: z.array(z.string()).optional(),
    }).strict();
    const branchB = z.object({
      kind: z.literal(`b${i}`),
      payload: nested,
      meta: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
    }).strict();
    nested = z.discriminatedUnion("kind", [branchA, branchB])
      .refine((v: any) => v.kind.length > 0, { message: "kind required" });
  }
  const pathologicalSchema = z.object({
    root: nested,
    extra_string: z.string().max(10_000).optional(),
    extra_records: z.array(z.object({ id: z.string(), n: z.number() })).max(100).optional(),
  }).strict();
  pathologicalTool = {
    name: "loadtest_pathological_schema",
    description: "Adversarial deeply-nested discriminated-union schema for benchmarking z.toJSONSchema cost.",
    schema: pathologicalSchema,
    premium: false,
    handler: async (_input: unknown, _ctx: any) => ({
      content: "pathological-tool-ack",
      hints: [],
    }),
  };
  loadTestTools.push(pathologicalTool);
}

// ─── S12 — synthetic many-tool schema explosion ───────────────────────────
// Each tool has a moderate-complexity schema: z.object with 5 fields incl.
// z.enum and z.array. Mirrors realistic cloudflare tools at scale.
if (MANY_TOOLS > 0) {
  for (let i = 0; i < MANY_TOOLS; i++) {
    const schemaI = z.object({
      account_id: z.string().describe("Account identifier"),
      tier: z.enum(["free", "pro", "team", "enterprise"]).describe("Plan tier"),
      filters: z.array(z.object({
        key: z.string(),
        op: z.enum(["eq", "neq", "in", "contains"]),
        value: z.string(),
      })).optional().describe("Filter predicates"),
      include_metadata: z.boolean().optional().default(false),
      window_days: z.number().int().min(1).max(365).optional().default(30),
    }).strict();
    loadTestTools.push({
      name: `synthetic_tool_${String(i).padStart(4, "0")}`,
      description: `Synthetic tool #${i} for S12 schema-explosion benchmark.`,
      schema: schemaI,
      premium: i % 7 === 0, // sprinkle premium gating
      handler: async () => ({ content: `synthetic-${i}-ok`, hints: [] }),
    });
  }
}

// ─── S17 — variable-body tool ─────────────────────────────────────────────
if (VARIABLE_BODY_TOOL) {
  const variableBodySchema = z.object({
    size_kb: z.number().int().min(1).max(8192).describe("Response body size in KB"),
  }).strict();
  loadTestTools.push({
    name: "variable_body_tool",
    description: "Returns a response of arbitrary size — for JSON.stringify cost profiling.",
    schema: variableBodySchema,
    premium: false,
    handler: async (input: { size_kb: number }) => {
      // ~1 KB per repeated chunk; precompute once per request
      const chunk = "x".repeat(1024);
      const content = chunk.repeat(input.size_kb);
      return { content, hints: [`Generated ${input.size_kb} KB body`] };
    },
  });
}

// ─── S18 — max-pages aggregator tool ──────────────────────────────────────
if (MAX_PAGES_TOOL) {
  const maxPagesSchema = z.object({
    account_id: z.string().describe("Account ID"),
  }).strict();
  loadTestTools.push({
    name: "max_pages_aggregator",
    description: "Aggregates up to HUGR_MAX_PAGES pages × 50 items each. Validates  ceiling.",
    schema: maxPagesSchema,
    premium: false,
    handler: async (_input: { account_id: string }) => {
      // Each page = 50 items; loop MAX_PAGES times.
      const items: Array<Record<string, unknown>> = [];
      for (let page = 0; page < MAX_PAGES; page++) {
        for (let i = 0; i < 50; i++) {
          items.push({
            id: `item-${page}-${i}`,
            name: `pagination-item-${page}-${i}`,
            value: page * 50 + i,
            timestamp: new Date().toISOString(),
            metadata: { page, index: i, source: "max-pages-tool" },
          });
        }
      }
      // Format as condensed CSV-ish content (mimics real handlers).
      const lines = items.map((it) =>
        `${it["id"]},${it["name"]},${it["value"]},${it["timestamp"]}`,
      );
      return {
        content: [
          `## Aggregated ${items.length} items across ${MAX_PAGES} pages`,
          ...lines,
        ].join("\n"),
        hints: [`Aggregation completed: ${items.length} items.`],
      };
    },
  });
}

const kernelServer = createServer({
  name: "hugr-loadtest",
  version: "1.0.0",
  corsOrigins: "*",
  identity,
  tools: loadTestTools,
  buildProvider: () => {
    if (PROVIDER_CHAOS) return buildChaosProvider();
    if (PROVIDER_LATENCY_MS > 0) {
      const inner = buildMockProvider();
      return {
        async get(path: string) {
          await new Promise((r) => setTimeout(r, PROVIDER_LATENCY_MS));
          return inner.get(path);
        },
      };
    }
    return buildMockProvider();
  },
  rateLimit: {
    windowMs: RL_WINDOW_MS,
    maxRequests: RL_MAX,
  },
  ...(slowMetricsSink ? { metricsSink: slowMetricsSink } : {}),
});

// ─── Node HTTP adapter ─────────────────────────────────────────────────────

const PORT = parseInt(process.env["PORT"] ?? "8787", 10);
const HOST = process.env["HOST"] ?? "127.0.0.1";

async function nodeReqToWebRequest(
  req: http.IncomingMessage,
): Promise<Request> {
  const url = `http://${HOST}:${PORT}${req.url ?? "/"}`;

  const headers: Record<string, string> = {};
  for (let i = 0; i < req.rawHeaders.length; i += 2) {
    const key = req.rawHeaders[i];
    const val = req.rawHeaders[i + 1];
    if (key && val) {
      headers[key.toLowerCase()] = val;
    }
  }

  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(chunk as Buffer);
  }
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
  webRes.headers.forEach((value, key) => {
    res.setHeader(key, value);
  });
  const body = await webRes.text();
  res.end(body);
}

// ─── HTTP Server ───────────────────────────────────────────────────────────

const server = http.createServer(async (req, res) => {
  // Adversarial-benchmark introspection endpoint — exposes the kernel
  // process's RSS so scripts that boot the server in a subprocess can
  // observe server-side memory growth (the runner's RSS doesn't include it).
  if (req.url === "/__bench/rss" && req.method === "GET") {
    const mem = process.memoryUsage();
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({
      rssMb: mem.rss / 1024 / 1024,
      heapUsedMb: mem.heapUsed / 1024 / 1024,
      heapTotalMb: mem.heapTotal / 1024 / 1024,
      externalMb: mem.external / 1024 / 1024,
      tsMs: Date.now(),
    }));
    return;
  }
  if (req.url === "/__bench/gc" && req.method === "POST") {
    // Triggers global.gc if exposed (--expose-gc); silent otherwise.
    if (typeof global.gc === "function") global.gc();
    res.statusCode = 200;
    res.end(JSON.stringify({ gced: typeof global.gc === "function" }));
    return;
  }
  try {
    const webReq = await nodeReqToWebRequest(req);
    const webRes = await kernelServer.handleRequest(webReq, {});
    await webResponseToNode(webRes, res);
  } catch (err) {
    console.error("[worker-host] unhandled error:", err);
    res.statusCode = 500;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32603, message: "Internal server error" },
    }));
  }
});

// BENCH-CHAOS CH-06 finding: Node.js http.createServer has no request-body
// timeout by default, making it susceptible to slow-loris attacks in direct
// Node deployments. Set explicit timeouts for non-Cloudflare-Workers usage.
// In production (CF Workers) the platform enforces its own connection limits.
const REQUEST_TIMEOUT_MS = parseInt(process.env["REQUEST_TIMEOUT_MS"] ?? "0", 10);
if (REQUEST_TIMEOUT_MS > 0) {
  server.headersTimeout = REQUEST_TIMEOUT_MS;
  server.requestTimeout = REQUEST_TIMEOUT_MS * 2;
}

server.listen(PORT, HOST, () => {
  console.log(`[worker-host] kernel server listening on http://${HOST}:${PORT}`);
  console.log(`[worker-host] tools loaded: ${loadTestTools.length}`);
  console.log(`[worker-host] rateLimit: ${RL_MAX} req / ${RL_WINDOW_MS}ms`);
  if (SINK_DELAY_MS > 0) console.log(`[worker-host] slow metrics sink: ${SINK_DELAY_MS}ms per record`);
  if (ERROR_RATE_PCT > 0) console.log(`[worker-host] handler error rate: ${ERROR_RATE_PCT}%`);
  if (PATHOLOGICAL_SCHEMA) console.log(`[worker-host] pathological schema tool: enabled`);
  if (MANY_TOOLS > 0) console.log(`[worker-host] many-tools mode: +${MANY_TOOLS} synthetic tools`);
  if (PROVIDER_CHAOS) console.log(`[worker-host] provider chaos mode: enabled`);
  if (PROVIDER_LATENCY_MS > 0) console.log(`[worker-host] provider latency: ${PROVIDER_LATENCY_MS}ms`);
  if (MAX_PAGES_TOOL) console.log(`[worker-host] max-pages aggregator tool enabled (MAX_PAGES=${MAX_PAGES})`);
  if (VARIABLE_BODY_TOOL) console.log(`[worker-host] variable-body tool enabled`);
  console.log(`[worker-host] PRO_USER_TOKEN: Bearer ${PRO_USER_TOKEN}`);
  console.log(`[worker-host] send SIGTERM or CTRL-C to stop`);
});

server.on("error", (err) => {
  console.error("[worker-host] server error:", err);
  process.exit(1);
});

process.on("SIGTERM", () => {
  server.close(() => {
    console.log("[worker-host] graceful shutdown complete");
    process.exit(0);
  });
});
