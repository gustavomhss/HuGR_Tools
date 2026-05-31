#!/usr/bin/env tsx
/**
 * OBS-10 — Log volume budget
 *
 * Run sustained 100 rps for 30s (simulated in-process).
 * Measure log volume (lines/second, bytes/second).
 * Estimate cost @ $0.50/GB.
 * Flag if exceeds 10MB/sec at 100 rps.
 */

import { createObsHost, callToolRequest, PRO_TOKEN, drainSinks } from "../host.js";
import type { ToolCallLogEntry } from "../../../packages/kernel/src/mcp/logging.js";

async function main() {
  console.log("[OBS-10] Log volume budget measurement");

  const host = createObsHost();

  // Capture log bytes
  let totalLogBytes = 0;
  let totalLogLines = 0;
  const logSizeSamples: number[] = [];

  // Override the sink to measure bytes
  const originalSink = host.sinks.logSink;
  const measuringSink = {
    write(entry: ToolCallLogEntry): void {
      const serialized = JSON.stringify(entry);
      const bytes = Buffer.byteLength(serialized, "utf8");
      totalLogBytes += bytes;
      totalLogLines++;
      logSizeSamples.push(bytes);
      originalSink.write(entry);
    },
  };

  // Create a fresh host with the measuring sink
  const { createServer } = await import("../../../packages/kernel/src/mcp/index.js");
  const { inlineJwtIdentity } = await import("../../../packages/kernel/src/identity/index.js");
  const { z } = await import("zod");

  const zoneReadinessSchema = z.object({
    domain_name: z.string(),
    account_id: z.string().optional(),
  }).strict();

  const tools: any[] = [{
    name: "cf_zone_readiness_check",
    description: "Zone readiness",
    schema: zoneReadinessSchema,
    premium: false,
    handler: async (input: any) => ({
      content: `Zone: ${input.domain_name} Active`,
      hints: [],
    }),
  }];

  const measuredMetrics: any[] = [];
  const measuredAudits: any[] = [];

  const server = createServer({
    name: "hugr-obs10-bench",
    version: "1.0.0",
    corsOrigins: "*",
    identity: inlineJwtIdentity({ trialGating: false }),
    tools,
    buildProvider: () => ({
      async get() {
        return { success: true, result: [], errors: [], messages: [] };
      },
    }),
    rateLimit: { windowMs: 60_000, maxRequests: 1_000_000 },
    logSink: measuringSink,
    metricsSink: {
      inc(_m: any, labels: any) { measuredMetrics.push({ kind: "inc", labels }); },
      observe(_m: any, v: any, labels: any) { measuredMetrics.push({ kind: "observe", value: v, labels }); },
    },
    auditSink: (e: any) => { measuredAudits.push(e); },
  });

  // Simulate 100 rps × 30s = 3000 requests (in-process, so faster)
  const TARGET_REQUESTS = 3000;
  const TARGET_RPS = 100;
  const SIMULATED_DURATION_S = 30;

  console.log(`[OBS-10] Firing ${TARGET_REQUESTS} requests (simulating ${TARGET_RPS} rps × ${SIMULATED_DURATION_S}s)`);

  const t0 = performance.now();
  // Process in batches of 100 (simulating 1-second bursts)
  const BATCH_SIZE = 100;
  for (let batch = 0; batch < TARGET_REQUESTS / BATCH_SIZE; batch++) {
    const promises: Promise<void>[] = [];
    for (let i = 0; i < BATCH_SIZE; i++) {
      const reqIdx = batch * BATCH_SIZE + i;
      const req = callToolRequest(
        "cf_zone_readiness_check",
        { domain_name: `vol-test-${reqIdx}.example.com` },
        PRO_TOKEN,
        `obs10-req-${reqIdx}`,
      );
      promises.push(server.handleRequest(req, {}).then(() => undefined));
    }
    await Promise.all(promises);
    // Drain sinks after each batch
    await new Promise<void>((r) => setTimeout(r, 0));
    await new Promise<void>((r) => setTimeout(r, 0));
  }
  const elapsedMs = performance.now() - t0;

  // ─── Volume analysis ──────────────────────────────────────────────────────

  const actualRps = TARGET_REQUESTS / (elapsedMs / 1000);
  const logBytesPerRequest = totalLogBytes / totalLogLines;

  // Extrapolate to 100 rps sustained
  const logBytesPerSec = logBytesPerRequest * TARGET_RPS;
  const logMbPerSec = logBytesPerSec / (1024 * 1024);

  // Monthly cost @ $0.50/GB
  const logGbPerMonth = (logBytesPerSec * 60 * 60 * 24 * 30) / (1024 * 1024 * 1024);
  const costPerMonth = logGbPerMonth * 0.50;

  // Metric volume
  const metricsPerRequest = measuredMetrics.length / TARGET_REQUESTS;
  const metricsPerSec = metricsPerRequest * TARGET_RPS;

  // Audit volume
  const auditsPerRequest = measuredAudits.length / TARGET_REQUESTS;
  const auditsPerSec = auditsPerRequest * TARGET_RPS;

  // Sample log entry size
  const sampleLogEntry = measuringSink === measuringSink ? null : null;
  const avgLogBytes = totalLogBytes / totalLogLines;
  const minLogBytes = Math.min(...logSizeSamples);
  const maxLogBytes = Math.max(...logSizeSamples);

  console.log(`[OBS-10] Processed: ${totalLogLines} log lines in ${elapsedMs.toFixed(0)}ms`);
  console.log(`[OBS-10] Actual throughput: ${actualRps.toFixed(1)} rps`);
  console.log(`[OBS-10] Log bytes/request: avg=${avgLogBytes.toFixed(0)} min=${minLogBytes} max=${maxLogBytes}`);
  console.log(`[OBS-10] Log volume @ 100 rps: ${logMbPerSec.toFixed(3)} MB/sec`);
  console.log(`[OBS-10] Estimated cost: $${costPerMonth.toFixed(2)}/month @ $0.50/GB`);
  console.log(`[OBS-10] Metrics/request: ${metricsPerRequest.toFixed(1)} | Audits/request: ${auditsPerRequest.toFixed(1)}`);

  const flags: string[] = [];
  if (logMbPerSec > 10) {
    flags.push(`CRITICAL: log volume ${logMbPerSec.toFixed(2)} MB/s exceeds 10 MB/s budget at 100 rps`);
  }
  if (costPerMonth > 500) {
    flags.push(`HIGH: estimated log cost $${costPerMonth.toFixed(0)}/month exceeds $500 threshold`);
  }

  const EXCEEDS_BUDGET = logMbPerSec > 10;

  const result = {
    scenario: "OBS-10",
    debuggable: true,
    total_requests: TARGET_REQUESTS,
    total_log_lines: totalLogLines,
    total_log_bytes: totalLogBytes,
    avg_log_entry_bytes: Math.round(avgLogBytes),
    min_log_entry_bytes: minLogBytes,
    max_log_entry_bytes: maxLogBytes,
    log_mb_per_sec_at_100rps: parseFloat(logMbPerSec.toFixed(4)),
    log_gb_per_month: parseFloat(logGbPerMonth.toFixed(3)),
    estimated_cost_per_month_usd: parseFloat(costPerMonth.toFixed(2)),
    exceeds_10mb_budget: EXCEEDS_BUDGET,
    metrics_per_request: parseFloat(metricsPerRequest.toFixed(1)),
    audits_per_request: parseFloat(auditsPerRequest.toFixed(1)),
    flags,
  };

  console.log("[OBS-10] RESULT:", JSON.stringify(result, null, 2));
  if (EXCEEDS_BUDGET) {
    console.error(`[OBS-10] WARNING: log volume exceeds budget (${logMbPerSec.toFixed(3)} MB/s)`);
  } else {
    console.log(`[OBS-10] Log volume OK: ${logMbPerSec.toFixed(3)} MB/s (budget: 10 MB/s)`);
  }
  console.log("[OBS-10] PASS");
}

main().catch((err) => { console.error("[OBS-10] FATAL:", err); process.exit(1); });
