#!/usr/bin/env tsx
/**
 * scripts/obs-bench/host.ts
 *
 * Boots a kernel instance with full sink capture for observability benchmarking.
 *
 * Unlike load-test/lib/host.ts (which boots a subprocess), this host wires
 * the kernel DIRECTLY in-process so every log entry, metric event, and audit
 * event is intercepted into typed arrays before assertions.
 *
 * This lets each obs-bench scenario:
 *   1. Fire a request
 *   2. Inspect exactly what signals were emitted
 *   3. Score: "could an SRE debug this from signals alone?"
 *
 * No subprocess needed — much lower latency and perfect capture fidelity.
 */

import { Buffer } from "node:buffer";
import { createServer } from "../../packages/kernel/src/mcp/index.js";
import { inlineJwtIdentity } from "../../packages/kernel/src/identity/index.js";
import type { AuditEvent } from "../../packages/kernel/src/mcp/types.js";
import type { ToolCallLogEntry, LogSink } from "../../packages/kernel/src/mcp/logging.js";
import type { MetricsSink, MetricLabels, CounterMetric, HistogramMetric } from "../../packages/kernel/src/mcp/metrics.js";
import { z } from "zod";

// ─── Auth helpers ───────────────────────────────────────────────────────────

export function makeToken(userId: string, plan: "free" | "pro" = "pro"): string {
  const payload = JSON.stringify({
    sub: userId,
    plan,
    scopes: ["hugr:tools"],
    trial_expires_at: null,
  });
  return Buffer.from(payload).toString("base64");
}

export const PRO_TOKEN = makeToken("obs-bench-pro-user", "pro");
export const FREE_TOKEN = makeToken("obs-bench-free-user", "free");

// ─── Captured sink types ────────────────────────────────────────────────────

export interface CapturedMetricEvent {
  kind: "inc" | "observe";
  metric: string;
  value?: number;
  labels: MetricLabels;
}

export interface CapturedSinks {
  logs: ToolCallLogEntry[];
  metrics: CapturedMetricEvent[];
  audits: AuditEvent[];
}

// ─── Sink factory ────────────────────────────────────────────────────────────

export function makeCapturedSinks(): CapturedSinks & {
  logSink: LogSink;
  metricsSink: MetricsSink;
  auditSink: (e: AuditEvent) => void;
  reset(): void;
} {
  const logs: ToolCallLogEntry[] = [];
  const metrics: CapturedMetricEvent[] = [];
  const audits: AuditEvent[] = [];

  const logSink: LogSink = {
    write(entry) {
      logs.push({ ...entry });
    },
  };

  const metricsSink: MetricsSink = {
    inc(metric: CounterMetric, labels: MetricLabels) {
      metrics.push({ kind: "inc", metric, labels: { ...labels } });
    },
    observe(metric: HistogramMetric, value: number, labels: MetricLabels) {
      metrics.push({ kind: "observe", metric, value, labels: { ...labels } });
    },
  };

  const auditSink = (e: AuditEvent) => {
    audits.push({ ...e });
  };

  return {
    logs, metrics, audits,
    logSink, metricsSink, auditSink,
    reset() {
      logs.length = 0;
      metrics.length = 0;
      audits.length = 0;
    },
  };
}

// ─── Mock provider types ────────────────────────────────────────────────────

interface MockProvider {
  get(path: string): Promise<{ success: boolean; result: unknown[]; errors: unknown[]; messages: unknown[] }>;
}

function buildNormalProvider(): MockProvider {
  return {
    async get(path) {
      if (path.includes("/zones") && !path.includes("/dns_records")) {
        return { success: true, result: [{ id: "zone-001", name: "example.com", status: "active" }], errors: [], messages: [] };
      }
      if (path.includes("/dns_records")) {
        return { success: true, result: [{ id: "rec-001", type: "A", name: "example.com", content: "1.2.3.4" }], errors: [], messages: [] };
      }
      if (path.includes("/accounts")) {
        return { success: true, result: [{ id: "acct-001", name: "Test Corp" }], errors: [], messages: [] };
      }
      return { success: true, result: [], errors: [], messages: [] };
    },
  };
}

// ─── Standard tools ─────────────────────────────────────────────────────────

const zoneReadinessSchema = z.object({
  domain_name: z.string().describe("Domain name"),
  account_id: z.string().optional().describe("Account ID"),
}).strict();

type ZRInput = z.infer<typeof zoneReadinessSchema>;

const alertPolicySchema = z.object({
  account_ids: z.array(z.string()).optional().describe("Account IDs"),
  history_days: z.number().optional().default(30).describe("Days of history"),
}).strict();

type APInput = z.infer<typeof alertPolicySchema>;

const dnsIncidentSchema = z.object({
  domain: z.string().describe("Domain"),
  account_id: z.string().describe("Account ID"),
}).strict();

type DIInput = z.infer<typeof dnsIncidentSchema>;

// ─── Server factory ──────────────────────────────────────────────────────────

export interface ObsHostOptions {
  providerOverride?: MockProvider;
  rateLimitMax?: number;
  rateLimitWindowMs?: number;
}

export interface ObsHost {
  handleRequest(req: Request): Promise<Response>;
  sinks: CapturedSinks & { reset(): void };
  _resetRateLimitStore(): void;
}

export function createObsHost(opts: ObsHostOptions = {}): ObsHost {
  const sinks = makeCapturedSinks();

  const provider = opts.providerOverride ?? buildNormalProvider();

  const tools: any[] = [
    {
      name: "cf_zone_readiness_check",
      description: "Zone readiness check",
      schema: zoneReadinessSchema,
      premium: false,
      handler: async (input: ZRInput, ctx: { provider: MockProvider }) => {
        const zones = await ctx.provider.get(`/zones?name=${input.domain_name}`);
        const zone = (zones.result as Array<{ id: string; name: string; status: string }>)[0]
          ?? { id: "zone-mock-001", name: input.domain_name, status: "active" };
        return {
          content: `Zone: ${zone.name}\nStatus: ${zone.status}\nZone ID: ${zone.id}`,
          hints: [],
        };
      },
    },
    {
      name: "cf_alert_policy_audit",
      description: "Alert policy audit",
      schema: alertPolicySchema,
      premium: false,
      handler: async (input: APInput, ctx: { provider: MockProvider }) => {
        const accounts = await ctx.provider.get("/accounts");
        return {
          content: `Audited ${accounts.result.length} account(s). History: ${input.history_days} days.`,
          hints: [],
        };
      },
    },
    {
      name: "cf_dns_incident_triage",
      description: "DNS incident triage",
      schema: dnsIncidentSchema,
      premium: true,
      handler: async (input: DIInput, ctx: { provider: MockProvider }) => {
        const records = await ctx.provider.get(`/zones/zone-001/dns_records`);
        return {
          content: `DNS triage for ${input.domain}. Account: ${input.account_id}. Records: ${records.result.length}`,
          hints: [],
        };
      },
    },
  ];

  const identity = inlineJwtIdentity({ trialGating: false });

  const server = createServer({
    name: "hugr-obs-bench",
    version: "1.0.0",
    corsOrigins: "*",
    identity,
    tools,
    buildProvider: () => provider,
    rateLimit: {
      windowMs: opts.rateLimitWindowMs ?? 60_000,
      maxRequests: opts.rateLimitMax ?? 100_000,
    },
    logSink: sinks.logSink,
    metricsSink: sinks.metricsSink,
    auditSink: sinks.auditSink,
  });

  return {
    handleRequest: (req) => server.handleRequest(req, {}),
    sinks,
    _resetRateLimitStore: () => server._resetRateLimitStore(),
  };
}

// ─── Request builders ────────────────────────────────────────────────────────

export function makeRequest(
  method: string,
  params: Record<string, unknown>,
  token: string,
  id: number | string = 1,
): Request {
  return new Request("http://localhost/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${token}`,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });
}

export function callToolRequest(
  toolName: string,
  args: Record<string, unknown>,
  token: string,
  id: number | string = 1,
): Request {
  return makeRequest(
    "tools/call",
    { name: toolName, arguments: args },
    token,
    id,
  );
}

/** Drain one tick of microtasks so queueMicrotask sinks fire before assertions. */
export async function drainSinks(): Promise<void> {
  // Three rounds: first fires queueMicrotask tasks; second/third gives async
  // sinks that themselves return a microtask (e.g. Promise.resolve()) a chance
  // to resolve. This is enough for synchronous sinks; async sinks add one more.
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));
}
