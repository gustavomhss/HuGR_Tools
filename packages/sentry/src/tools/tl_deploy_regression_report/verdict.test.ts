// Incident-protocol tests for sentry_deploy_regression_report: happy path and degraded paths.

import { describe, it, expect } from "vitest";
import type { ToolContext } from "@hugr/kernel/tool";
import { InMemoryFingerprintStore, type ApmSignalSource, type EdgeSignalSource } from "@hugr-datadog/shared/incident/protocol";
import type { SentryClient } from "../../adapter/client.js";
import { deployRegressionReportHandler } from "./handler.js";

const M = 60_000;
const DEPLOY = Date.parse("2026-12-08T14:00:00Z");
const NOW = DEPLOY + 90 * M;

const RELEASE = {
  version: "checkout@42.0.0", shortVersion: "42.0.0", dateCreated: new Date(DEPLOY - 20 * M).toISOString(), dateReleased: new Date(DEPLOY - 5 * M).toISOString(),
  lastCommit: { id: "abcdef1234567", message: "feat: new totals", dateCreated: new Date(DEPLOY - 60 * M).toISOString(), author: { name: "alice" } },
  projects: [{ id: "1", slug: "checkout-api", name: "Checkout" }], newGroups: 3,
};
const DEPLOYS = [{ id: "d1", environment: "production", dateStarted: new Date(DEPLOY - 5 * M).toISOString(), dateFinished: new Date(DEPLOY).toISOString(), name: "d1" }];
const issue = (id: string, minAfter: number, count: number, users: number, priority = "high") => ({
  id, title: `TypeError #${id}`, culprit: "cart.ts in computeTotal", status: "unresolved", priority,
  firstSeen: new Date(DEPLOY + minAfter * M).toISOString(), lastSeen: new Date(NOW - M).toISOString(), count: String(count),
  project: { id: "1", slug: "checkout-api" }, assignedTo: null, firstRelease: { version: "checkout@42.0.0" }, userCount: users,
});
const ISSUES = [issue("11", 6, 900, 120, "critical"), issue("12", 9, 600, 80), issue("13", 25, 300, 30)];
const TOP = { id: "11", title: "TypeError #11", culprit: "cart.ts in computeTotal", permalink: "https://sentry.io/i/11", assignedTo: null, metadata: { type: "TypeError", value: "x" }, lastRelease: null };

function provider(opts: { failDeploys?: boolean; issues?: unknown[] } = {}): SentryClient {
  return {
    get: async (path: string) => {
      if (path.endsWith("/deploys/")) { if (opts.failDeploys) throw new Error("HTTP 500"); return DEPLOYS; }
      if (/\/issues\/\d+\/$/.test(path)) return TOP;
      if (path.endsWith("/issues/")) return opts.issues ?? ISSUES;
      if (path.includes("/releases/")) return RELEASE;
      throw new Error(path);
    },
  } as unknown as SentryClient;
}

const grid = (f: (min: number) => number) => Array.from({ length: 200 }, (_, i) => ({ t: DEPLOY - 120 * M + i * M, v: f(i - 120) })).filter((p) => p.t < NOW);
const edge: EdgeSignalSource = {
  statusSeries: async () => ({
    total: grid(() => 1000), edge5xx: grid((m) => (m >= 6 ? 40 : 1)), origin5xx: grid((m) => (m >= 6 ? 40 : 1)), edgeOnly5xx: grid(() => 0),
    totalRequests: 0, total5xx: 0, byStatus: {}, top5xxColos: [{ key: "GRU", count: 10 }], top5xxCountries: [], top5xxPaths: [{ key: "/api/cart/total", count: 10 }],
  }),
  rayLookup: async () => [],
};
const apm: ApmSignalSource = {
  errorSeries: async () => ({ errors: grid((m) => (m >= 5 ? 30 : 0)), hits: grid(() => 1000), totalErrors: 0, totalHits: 0, queries: { errors: "e", hits: "h" } }),
  findTraces: async () => [],
};

const ctx = (extras: Record<string, unknown>, p = provider()): ToolContext<SentryClient> => ({
  provider: p, clock: { now: () => NOW }, user: { id: "u", plan: "pro", scopes: [] } as never, env: {},
  extras: { fingerprintStore: new InMemoryFingerprintStore(), ...extras },
});
const ARGS = { organization_slug: "acme", version: "checkout@42.0.0", environment: "production", correlate: { cloudflare_zone_id: "0123456789abcdef0123456789abcdef", datadog_service: "checkout-api", usd_per_request: 0.05 } };

describe("sentry_deploy_regression_report — incident protocol", () => {
  it("happy path: 'release added N issues, $X', onset +min, rollback with git revert <sha>", async () => {
    const r = await deployRegressionReportHandler(ARGS as never, ctx({ incidentSources: { edge, apm, unavailable: {} } }));
    const d = r.hints![0]!;
    expect(d).toContain("Release checkout@42.0.0 (commit abcdef1 by alice) added 3 new issues (1800 events, 230 users)");
    expect(d).toContain("first new issue +6 min after deploy");
    expect(d).toMatch(/Cloudflare 5xx \d+\.\d%/);
    expect(d).toContain("REGRESSION_CONFIRMED");
    expect(d).toMatch(/~\$90 estimated impact/);
    const skill = (r as unknown as { skill: { next_actions: Array<{ action: string; when: string; command: string }> } }).skill;
    const rb = skill.next_actions[0]!;
    expect(rb.command).toContain("git revert --no-edit abcdef1");
    expect(rb.when).toMatch(/now 0\.\d\d\) AND 3 new issues \/ 1800 events/);
    expect(r.content).toContain("## Degraded\nAll signals available");
    expect(r.content.split("\n")[0]).toContain("Deploy regression report for checkout@42.0.0");
  });

  it("CLEAN_CODE_INFRA_DEGRADED when error rates jump with zero new issues", async () => {
    const r = await deployRegressionReportHandler(ARGS as never, ctx({ incidentSources: { edge, apm, unavailable: {} } }, provider({ issues: [] })));
    expect(r.hints![0]).toContain("added 0 new issues");
    expect(r.hints![0]).toContain("look at infra/dependencies");
    expect(r.content).toContain("Do NOT roll back the code");
  });

  it("degraded: no cross-system creds and failing deploys endpoint → named penalties, lower confidence", async () => {
    const r = await deployRegressionReportHandler(ARGS as never, ctx({ incidentSources: { edge: null, apm: null, unavailable: {} } }, provider({ failDeploys: true })));
    expect(r.content).toMatch(/cloudflare_edge \(cloudflare\) not_configured.*−0\.15/);
    expect(r.content).toMatch(/datadog_apm \(datadog\) not_configured.*−0\.15/);
    expect(r.content).toMatch(/sentry_deploys \(sentry\) failed.*−0\.10/);
    const conf = Number(/confidence (0\.\d\d)/.exec(r.hints![0]!)![1]);
    expect(conf).toBeLessThan(0.6);
    expect(r.content).toContain("Close the blind spot");
  });
});
