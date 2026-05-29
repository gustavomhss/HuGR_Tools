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

const loadTestTools = [zoneReadinessTool, alertPolicyTool, dnsIncidentTool] as Parameters<typeof createServer>[0]["tools"];

const kernelServer = createServer({
  name: "hugr-loadtest",
  version: "1.0.0",
  corsOrigins: "*",
  identity,
  tools: loadTestTools,
  buildProvider: () => buildMockProvider(),
  rateLimit: {
    windowMs: 60_000,
    maxRequests: 100_000, // effectively unlimited — rate-limit stress scenario uses single-user fixed token
  },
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

server.listen(PORT, HOST, () => {
  console.log(`[worker-host] kernel server listening on http://${HOST}:${PORT}`);
  console.log(`[worker-host] tools loaded: ${loadTestTools.length} (cf_zone_readiness_check, cf_alert_policy_audit, cf_dns_incident_triage)`);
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
