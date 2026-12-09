// Incident-protocol tests for pd_deployment_rca: happy path, contradiction, degraded paths.

import { describe, it, expect } from "vitest";
import type { ToolContext } from "@hugr/kernel/tool";
import { InMemoryFingerprintStore, type ApmSignalSource, type EdgeSignalSource, type Point } from "@hugr-datadog/shared/incident/protocol";
import type { PagerDutyClient } from "../../adapter/client.js";
import { deploymentRcaHandler } from "./handler.js";
import { parseGitHubLinks } from "./verdict.js";

const M = 60_000;
const DEPLOY = Date.parse("2026-12-08T13:55:00Z");
const CREATED = DEPLOY + 11 * M;
const NOW = CREATED + 30 * M;

const INCIDENT = {
  incident: {
    id: "Q1ABC", title: "checkout 5xx > 2%", status: "triggered", urgency: "high", created_at: new Date(CREATED).toISOString(), resolved_at: null,
    service: { id: "PSVC1", name: "checkout" }, escalation_policy: { id: "EP1", name: "Checkout primary" },
  },
};
const CHANGE = {
  id: "CE1", summary: "Deploy checkout v42", type: "change_event", timestamp: new Date(DEPLOY).toISOString(),
  services: [{ id: "PSVC1", name: "checkout" }], links: [{ href: "https://github.com/acme/checkout/commit/abcdef1234567890abcdef1234567890abcdef12", text: "commit" }],
};
const METRICS = { data: [{ mean_time_to_resolve: 2520, mean_time_to_first_ack: 120, total_incident_count: 14, service_id: "PSVC1" }] };

function provider(opts: { failMetrics?: boolean } = {}): PagerDutyClient {
  return {
    get: async (path: string) => {
      if (path.endsWith("/related_change_events")) return { change_events: [CHANGE] };
      if (path.startsWith("/incidents/")) return INCIDENT;
      throw new Error(path);
    },
    post: async () => { if (opts.failMetrics) throw new Error("HTTP 503"); return METRICS; },
  } as unknown as PagerDutyClient;
}

const series = (onsetMin: number, hi: number, lo: number): Point[] =>
  Array.from({ length: 300 }, (_, i) => ({ t: DEPLOY - 120 * M + i * M, v: i - 120 >= onsetMin ? hi : lo })).filter((p) => p.t < NOW);
const edgeAt = (onsetMin: number): EdgeSignalSource => ({
  statusSeries: async () => ({
    total: series(onsetMin, 1000, 1000), edge5xx: series(onsetMin, 50, 1), origin5xx: series(onsetMin, 50, 1), edgeOnly5xx: series(onsetMin, 0, 0),
    totalRequests: 0, total5xx: 0, byStatus: {}, top5xxColos: [{ key: "GRU", count: 1 }], top5xxCountries: [], top5xxPaths: [],
  }),
  rayLookup: async () => [],
});
const apm: ApmSignalSource = {
  errorSeries: async () => ({ errors: series(6, 40, 0), hits: series(6, 1000, 1000), totalErrors: 0, totalHits: 0, queries: { errors: "e", hits: "h" } }),
  findTraces: async () => [],
};

const ctx = (extras: Record<string, unknown>, p = provider()): ToolContext<PagerDutyClient> => ({
  provider: p, clock: { now: () => NOW }, user: { id: "u", plan: "pro", scopes: [] } as never, env: { HUGR_USD_PER_REQUEST: "0.01" },
  extras: { fingerprintStore: new InMemoryFingerprintStore(), ...extras },
});
const ARGS = { incident_id: "Q1ABC", mode: "CORRELATION", lookback_hours: 24, baseline_days: 30, correlate: { cloudflare_zone_id: "0123456789abcdef0123456789abcdef", datadog_service: "checkout" } };

describe("pd_deployment_rca — incident protocol", () => {
  it("parses GitHub commit / PR links", () => {
    expect(parseGitHubLinks([{ href: "https://github.com/acme/api/pull/42" }], "see https://github.com/acme/api/commit/abc1234")).toEqual([
      { repo: "acme/api", kind: "pull", ref: "42", url: "https://github.com/acme/api/pull/42" },
      { repo: "acme/api", kind: "commit", ref: "abc1234", url: "https://github.com/acme/api/commit/abc1234" },
    ]);
  });

  it("happy path: 'Deploy at T caused incident, onset +X min', revert command, MTTR projection", async () => {
    const r = await deploymentRcaHandler(ARGS, ctx({ incidentSources: { edge: edgeAt(5), apm, unavailable: {} } }));
    const d = r.hints![0]!;
    expect(d).toContain('Deploy "Deploy checkout v42" at 2026-12-08 13:55Z caused PD incident Q1ABC (checkout)');
    expect(d).toContain("paged +11 min after the change");
    expect(d).toContain("error onset +5 min after it (first mover cf_edge_5xx)");
    expect(d).toContain("alert lag 6 min");
    expect(d).toContain("GitHub commit abcdef1 (acme/checkout)");
    expect(d).toMatch(/if it runs to the 42-min MTTR baseline/);
    expect(d).toContain("DEPLOY_CAUSED");
    const skill = (r as unknown as { skill: { next_actions: Array<{ command: string; when: string }> } }).skill;
    expect(skill.next_actions[0]!.command).toBe("git fetch origin && git revert --no-edit abcdef1234567890abcdef1234567890abcdef12 && git push origin HEAD");
    expect(skill.next_actions[0]!.when).toContain("error onset +5 min after the change");
    expect(r.content.split("\n")[0]).toContain("Showing 1 change events for incident Q1ABC");
  });

  it("contradiction: errors started 30 min before the deploy → NOT_DEPLOY, no rollback", async () => {
    const early: ApmSignalSource = { ...apm, errorSeries: async () => ({ errors: series(-30, 40, 0), hits: series(-30, 1000, 1000), totalErrors: 0, totalHits: 0, queries: { errors: "e", hits: "h" } }) };
    const r = await deploymentRcaHandler(ARGS, ctx({ incidentSources: { edge: edgeAt(-30), apm: early, unavailable: {} } }));
    expect(r.hints![0]).toContain("was NOT caused by");
    expect(r.hints![0]).toContain("error onset -30 min");
    expect(r.content).toContain("Don't roll back");
    expect(r.content).not.toContain("git revert");
  });

  it("degraded: no Cloudflare/Datadog and MTTR analytics down → proximity-only verdict with penalties", async () => {
    const r = await deploymentRcaHandler(ARGS, ctx({ incidentSources: { edge: null, apm: null, unavailable: {} } }, provider({ failMetrics: true })));
    expect(r.hints![0]).toContain("caused PD incident Q1ABC");
    expect(r.hints![0]).not.toContain("error onset");
    expect(r.content).toMatch(/cloudflare_edge \(cloudflare\) not_configured.*−0\.15/);
    expect(r.content).toMatch(/pagerduty_analytics \(pagerduty\) failed.*−0\.10/);
    const conf = Number(/confidence (0\.\d\d)/.exec(r.hints![0]!)![1]);
    expect(conf).toBeLessThan(0.6);
  });
});
