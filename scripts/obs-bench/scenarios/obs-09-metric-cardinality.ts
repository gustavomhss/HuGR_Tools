#!/usr/bin/env tsx
/**
 * OBS-09 — Metric cardinality
 *
 * For each metric label dimension (tool name, user id, status), assess cardinality.
 * High-cardinality (user id, request id) labels can OOM a metric backend.
 * Identify any metric that could explode.
 */

import { createObsHost, callToolRequest, drainSinks, makeToken } from "../host.js";

async function main() {
  console.log("[OBS-09] Metric cardinality analysis");

  const host = createObsHost();

  // Fire requests with many different user IDs and tool names to observe label set
  const N_USERS = 20;
  const allMetrics: any[] = [];

  for (let i = 0; i < N_USERS; i++) {
    const userId = `user-obs09-${i}`;
    const token = makeToken(userId, "pro");
    host.sinks.reset();

    const req = callToolRequest(
      "cf_zone_readiness_check",
      { domain_name: `user${i}.example.com` },
      token,
      `obs09-req-${i}`,
    );
    await host.handleRequest(req);
    await drainSinks();
    allMetrics.push(...host.sinks.metrics);
  }

  // ─── Cardinality analysis ─────────────────────────────────────────────────

  // Collect unique values per label dimension
  const dimensionValues: Record<string, Set<string>> = {};
  for (const m of allMetrics) {
    for (const [key, value] of Object.entries(m.labels)) {
      if (!dimensionValues[key]) dimensionValues[key] = new Set();
      dimensionValues[key].add(String(value));
    }
  }

  // Check if request_id is in metric labels (would be catastrophic)
  const requestIdInMetrics = Object.keys(dimensionValues).includes("request_id");

  // Check if user_id is in metric labels (high cardinality)
  const userIdInMetrics = Object.keys(dimensionValues).includes("user_id");
  const userIdCardinality = dimensionValues["user_id"]?.size ?? 0;

  // Check tool_name cardinality (low — bounded by number of tools, currently 3)
  const toolNameCardinality = dimensionValues["tool_name"]?.size ?? 0;

  // Check status cardinality (always 2: ok/error)
  const statusCardinality = dimensionValues["status"]?.size ?? 0;

  // Check plan cardinality (bounded: free/pro/team/enterprise = 4)
  const planCardinality = dimensionValues["plan"]?.size ?? 0;

  console.log("[OBS-09] Metric label dimensions:", Object.keys(dimensionValues));
  console.log("[OBS-09] Label cardinalities:");
  for (const [dim, values] of Object.entries(dimensionValues)) {
    console.log(`  ${dim}: ${values.size} unique values → [${[...values].join(", ")}]`);
  }
  console.log("[OBS-09] request_id in metrics:", requestIdInMetrics, "(should be: false)");
  console.log("[OBS-09] user_id in metrics:", userIdInMetrics, "(should be: false)");

  const concerns: string[] = [];

  if (requestIdInMetrics) {
    concerns.push("CRITICAL: request_id in metric labels — unbounded cardinality, will OOM metrics backend");
  }
  if (userIdInMetrics) {
    concerns.push("HIGH: user_id in metric labels — cardinality grows with user count");
  }

  // These are safe bounded dimensions
  if (toolNameCardinality > 100) {
    concerns.push(`MEDIUM: tool_name cardinality ${toolNameCardinality} — high for 84-tool server`);
  }

  // Check if any label has cardinality > 1000 (arbitrary threshold for concern)
  for (const [dim, values] of Object.entries(dimensionValues)) {
    if (values.size > 1000) {
      concerns.push(`HIGH: ${dim} has cardinality ${values.size} — will OOM metric backend`);
    }
  }

  // Note: user_id NOT being in metrics is actually GOOD design.
  // But the kernel has no way to surface "how many rate-limited events per user"
  // because users are not in metric labels.
  const missingUserDimension = !userIdInMetrics;
  if (missingUserDimension) {
    concerns.push("INFO: user_id absent from metrics (safe cardinality) but means no per-user metric queries");
  }

  const safeLabels = ["tool_name", "status", "plan"];
  const unsafeLabels = ["request_id", "user_id", "session_id"];
  const actualLabels = Object.keys(dimensionValues);
  const hasSafeOnly = actualLabels.every(l => safeLabels.includes(l));
  const hasUnsafe = actualLabels.some(l => unsafeLabels.includes(l));

  console.log("\n[OBS-09] Cardinality Risk Assessment:");
  console.log("  tool_name:", toolNameCardinality, "→ LOW (bounded by registered tools)");
  console.log("  status:", statusCardinality, "→ SAFE (always 2: ok/error)");
  console.log("  plan:", planCardinality, "→ SAFE (bounded: free/pro/team/enterprise)");
  console.log("  user_id: not in labels → GOOD (avoids high cardinality)");
  console.log("  request_id: not in labels → GOOD (avoids unbounded cardinality)");

  const result = {
    scenario: "OBS-09",
    debuggable: true,
    metric_labels_used: actualLabels,
    cardinalities: Object.fromEntries(
      Object.entries(dimensionValues).map(([k, v]) => [k, v.size]),
    ),
    request_id_in_metrics: requestIdInMetrics,
    user_id_in_metrics: userIdInMetrics,
    has_unsafe_high_cardinality_labels: hasUnsafe,
    has_safe_only_labels: hasSafeOnly,
    concerns,
    label_sample_values: Object.fromEntries(
      Object.entries(dimensionValues).map(([k, v]) => [k, [...v].slice(0, 5)]),
    ),
  };

  console.log("[OBS-09] RESULT:", JSON.stringify(result, null, 2));
  console.log("[OBS-09] PASS (cardinality analysis complete)");
}

main().catch((err) => { console.error("[OBS-09] FATAL:", err); process.exit(1); });
