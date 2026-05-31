#!/usr/bin/env tsx
/**
 * scripts/mcp-conformance/host.ts
 *
 * Boots a real @hugr/kernel MCP server on a Node http.Server and exposes
 * helpers (start/stop, makeToken, URL) used by every conformance scenario.
 *
 * Three realistic tools are registered (no provider mocking beyond the HTTP
 * boundary — handlers run end-to-end through the full kernel dispatch chain):
 *
 *   - cf_zone_readiness_check   (free, required + optional params)
 *   - cf_alert_policy_audit     (free, all-optional params)
 *   - cf_dns_incident_triage    (premium, default values)
 *
 * Auth: inline-JWT identity. Token = base64({sub, plan, scopes}).
 */

import http from "node:http";
import { Buffer } from "node:buffer";
import { z } from "zod";
import { applySecureTimeouts } from "../_shared/secure-http-server.js";

import { createServer } from "../../packages/kernel/src/mcp/index.js";
import { inlineJwtIdentity } from "../../packages/kernel/src/identity/index.js";
import type { ServerInstance } from "../../packages/kernel/src/mcp/types.js";

// ─── token helpers (inline-JWT identity) ───────────────────────────────────

export function makeToken(userId: string, plan: "free" | "pro" = "pro"): string {
  const payload = JSON.stringify({
    sub: userId,
    plan,
    scopes: ["hugr:tools"],
    trial_expires_at: null,
  });
  return Buffer.from(payload).toString("base64");
}

export const PRO_TOKEN = makeToken("conformance-pro-user", "pro");
export const FREE_TOKEN = makeToken("conformance-free-user", "free");

// ─── mock provider (stable, deterministic) ─────────────────────────────────

interface MockEnv {
  success: boolean;
  result: unknown[];
  errors: unknown[];
  messages: unknown[];
  result_info?: { total_count: number; count: number };
}

function mockEnvelope(result: unknown[]): Promise<MockEnv> {
  return Promise.resolve({
    success: true,
    result,
    errors: [],
    messages: [],
    result_info: { total_count: result.length, count: result.length },
  });
}

interface MockProvider {
  get(path: string): Promise<MockEnv>;
}

function buildMockProvider(): MockProvider {
  return {
    get(path: string) {
      if (path.includes("/zones") && !path.includes("/dns_records")) {
        return mockEnvelope([{ id: "zone-001", name: "example.com", status: "active" }]);
      }
      if (path.includes("/dns_records")) {
        return mockEnvelope([{ id: "rec-A", type: "A", name: "example.com", content: "1.2.3.4" }]);
      }
      if (path.includes("/accounts")) {
        return mockEnvelope([{ id: "acct-001", name: "MCP-Conformance Corp" }]);
      }
      return mockEnvelope([]);
    },
  };
}

// ─── tools ─────────────────────────────────────────────────────────────────

const zoneReadinessSchema = z
  .object({
    domain_name: z.string().describe("Domain to check"),
    account_id: z.string().optional().describe("Cloudflare account id"),
  })
  .strict();

const zoneReadinessTool = {
  name: "cf_zone_readiness_check",
  description: "Validates zone onboarding readiness (free tier).",
  schema: zoneReadinessSchema,
  premium: false,
  handler: async (
    input: z.infer<typeof zoneReadinessSchema>,
    ctx: { provider: MockProvider },
  ) => {
    const zones = await ctx.provider.get(`/zones?name=${input.domain_name}`);
    const zone = (zones.result as Array<{ id: string; name: string; status: string }>)[0];
    return {
      content: [
        `Zone readiness for ${input.domain_name}`,
        `Zone ID: ${zone?.id ?? "n/a"}`,
        `Status: ${zone?.status ?? "n/a"}`,
        `Account: ${input.account_id ?? "auto"}`,
      ].join("\n"),
      hints: ["Zone status active = operational."],
    };
  },
};

const alertPolicySchema = z
  .object({
    account_ids: z.array(z.string()).optional(),
    destination_type: z.string().optional().default("all"),
    history_days: z.number().int().min(1).max(90).optional().default(30),
  })
  .strict();

const alertPolicyTool = {
  name: "cf_alert_policy_audit",
  description: "Audits alert notification policies across accounts (free tier).",
  schema: alertPolicySchema,
  premium: false,
  handler: async (
    input: z.infer<typeof alertPolicySchema>,
    ctx: { provider: MockProvider },
  ) => {
    const accounts = await ctx.provider.get("/accounts");
    return {
      content: `Audited ${(accounts.result as unknown[]).length} account(s); destination=${input.destination_type}; days=${input.history_days}.`,
      hints: ["Coverage states: ACTIVE | BROKEN | SILENT | UNCOVERED."],
    };
  },
};

const dnsIncidentSchema = z
  .object({
    domain: z.string(),
    account_id: z.string(),
    incident_type: z.string().optional().default("resolution_failure"),
  })
  .strict();

const dnsIncidentTool = {
  name: "cf_dns_incident_triage",
  description: "Triages DNS incidents (premium tier).",
  schema: dnsIncidentSchema,
  premium: true,
  handler: async (
    input: z.infer<typeof dnsIncidentSchema>,
    ctx: { provider: MockProvider },
  ) => {
    const records = await ctx.provider.get(
      `/zones/zone-001/dns_records?name=${input.domain}`,
    );
    return {
      content: [
        `DNS triage: ${input.domain}`,
        `Incident: ${input.incident_type}`,
        `Records: ${(records.result as unknown[]).length}`,
      ].join("\n"),
      hints: [],
    };
  },
};

// ─── server build ──────────────────────────────────────────────────────────

export interface Host {
  url: string;
  baseUrl: string;
  port: number;
  stop: () => Promise<void>;
}

export async function startHost(opts: { port?: number } = {}): Promise<Host> {
  const port = opts.port ?? 0; // 0 = OS-picked port
  const host = "127.0.0.1";

  const identity = inlineJwtIdentity({
    headerName: "Authorization",
    trialGating: false,
  });

  const kernel: ServerInstance = createServer({
    name: "hugr-mcp-conformance",
    version: "1.0.0",
    corsOrigins: "*",
    identity,
    tools: [zoneReadinessTool, alertPolicyTool, dnsIncidentTool] as any,
    buildProvider: () => buildMockProvider(),
    rateLimit: { windowMs: 60_000, maxRequests: 100_000 },
  });

  const server = http.createServer(async (req, res) => {
    try {
      const url = `http://${host}:${actualPort}${req.url ?? "/"}`;
      const headers: Record<string, string> = {};
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        const k = req.rawHeaders[i];
        const v = req.rawHeaders[i + 1];
        if (k && v) headers[k.toLowerCase()] = v;
      }
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const body = chunks.length ? Buffer.concat(chunks) : undefined;

      const webReq = new Request(url, {
        method: req.method ?? "GET",
        headers,
        body: body && body.length > 0 ? body : undefined,
      });
      const webRes = await kernel.handleRequest(webReq, {});
      res.statusCode = webRes.status;
      webRes.headers.forEach((value, key) => res.setHeader(key, value));
      const text = await webRes.text();
      res.end(text);
    } catch (err) {
      console.error("[mcp-host] unhandled error:", err);
      res.statusCode = 500;
      res.setHeader("content-type", "application/json");
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32603, message: "Internal server error" },
        }),
      );
    }
  });

  // F-CHAOS-01: Apply slow-loris mitigations.
  applySecureTimeouts(server);

  let actualPort = port;
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      const addr = server.address();
      if (addr && typeof addr === "object") actualPort = addr.port;
      resolve();
    });
  });

  const baseUrl = `http://${host}:${actualPort}`;

  return {
    url: baseUrl,
    baseUrl,
    port: actualPort,
    stop: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}

// ─── CLI mode (start and run forever) ─────────────────────────────────────

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  startHost({ port: parseInt(process.env["PORT"] ?? "8788", 10) }).then((h) => {
    console.log(`[mcp-host] listening on ${h.url}`);
    console.log(`[mcp-host] PRO token: ${PRO_TOKEN}`);
    console.log(`[mcp-host] FREE token: ${FREE_TOKEN}`);
    process.on("SIGTERM", () => h.stop().then(() => process.exit(0)));
    process.on("SIGINT", () => h.stop().then(() => process.exit(0)));
  });
}
