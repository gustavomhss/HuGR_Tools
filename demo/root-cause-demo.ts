#!/usr/bin/env tsx
/**
 * Fixture-driven demo — proves the tool works end-to-end without live Datadog.
 *
 * It runs the REAL `rootCauseHandler` (the same code the worker ships) against a
 * synthetic incident: a deploy 15 min ago, an error-rate spike, elevated p99, and
 * error logs. No network, no credentials — the provider is a fake returning
 * fixture data shaped exactly like the Datadog APIs. The point: watch the handler
 * fan out to 8 sources, correlate them around the incident, and emit a real RCA.
 *
 *   pnpm tsx demo/root-cause-demo.ts
 */
import { rootCauseHandler } from "../packages/core/src/tools/rootCause.js";

const now = Date.now();
const agoSec = (min: number) => Math.floor((now - min * 60_000) / 1000);

// Fake Datadog provider — each method returns fixture data in the real API shape.
const provider = {
  // /v1/events → { events: [{ date_happened, title, text, tags }] }
  searchEvents: async () => ({
    events: [
      { date_happened: agoSec(15), title: "deployment", text: "deploy checkout v2.4.1 — payment-retry refactor", tags: ["service:checkout"] },
      { date_happened: agoSec(43), title: "config change", text: "feature flag payment_retry=on", tags: ["service:checkout"] },
    ],
  }),
  // queryMetrics is called 5x in order: p99, p50, errRate, throughput, errBaseline
  queryMetrics: (() => {
    const series = [0.480 /*p99 480ms*/, 0.060 /*p50 60ms*/, 0.083 /*err 8.3%*/, 55 /*rps*/, 0.021 /*err baseline 2.1%*/];
    let i = 0;
    return async () => ({ series: [{ pointlist: [[now, series[i++ % series.length]]] }] });
  })(),
  // /v2/spans, /v2/logs/events → { data: [...] }
  querySpans: async () => ({ data: [] }),
  searchLogs: async () => ({
    data: [
      { attributes: { message: "PaymentRetryError: max retries exceeded calling payments-api", status: "error", timestamp: agoSec(12) } },
      { attributes: { message: "PaymentRetryError: max retries exceeded calling payments-api", status: "error", timestamp: agoSec(9) } },
      { attributes: { message: "upstream timeout: payments-api 504", status: "error", timestamp: agoSec(6) } },
    ],
  }),
  getMonitors: async () => [
    { name: "checkout — error rate > 5%", overall_state: "Alert" },
    { name: "checkout — p99 latency", overall_state: "Warn" },
  ],
  getSLOs: async () => ({ data: [{ name: "checkout availability 99.9%", attributes: { name: "checkout availability 99.9%" } }] }),
  getIncidents: async () => ({ data: [] }),
  getServiceCatalog: async () => ({ data: [] }),
};

const ctx = {
  user: { id: "demo", plan: "pro", scopes: ["hugr:tools"] },
  provider,
  clock: { now: () => now },
  env: {},
};

const banner = (s: string) => console.log(`\n\x1b[1m\x1b[36m${s}\x1b[0m`);

async function main() {
  banner("── SCENARIO ──────────────────────────────────────────────");
  console.log("Service `checkout` is throwing. On call, you run one tool.");
  console.log("The tool has NO idea what happened — it fans out to 8 Datadog");
  console.log("sources and correlates them. (Provider is a fixture, not live.)\n");

  const result = await rootCauseHandler(
    { service: "checkout", timeframe: "1h", environment: "production", include_dependencies: false },
    ctx as never,
  );

  banner("── TOOL OUTPUT (the real handler's correlated RCA) ────────");
  console.log(result.content);

  if (result.hints?.length) {
    banner("── HINTS (what the tool surfaced for the agent) ───────────");
    for (const h of result.hints) console.log(" •", h);
  }
  banner("──────────────────────────────────────────────────────────");
  console.log("Every number above came from the fixture, correlated by the");
  console.log("shipping handler. Swap the fake provider for a real DatadogClient");
  console.log("(BYOK header) and the same code runs against production.\n");
}

main().catch((e) => { console.error(e); process.exit(1); });
