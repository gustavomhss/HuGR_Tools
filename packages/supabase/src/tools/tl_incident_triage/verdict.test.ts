// Incident-protocol tests for supabase_incident_triage: happy path, degraded paths, memory.

import { describe, it, expect } from "vitest";
import type { ToolContext } from "@hugr/kernel/tool";
import { InMemoryFingerprintStore, type ApmSignalSource, type EdgeSignalSource, type Point } from "@hugr-datadog/shared/incident/protocol";
import type { SupabaseProvider } from "../../adapter/client.js";
import { incidentTriageHandler } from "./handler.js";
import { parseTs, surfaceOf } from "./verdict.js";

const M = 60_000;
const NOW = Date.parse("2026-12-08T15:00:00Z");
const ONSET = NOW - 20 * M;
const REF = "abcdefghijklmnopqrst";

const rows = Array.from({ length: 120 }, (_, i) => {
  const t = NOW - 120 * M + i * M;
  const bad = t >= ONSET ? 40 : i % 3;
  return { timestamp: new Date(t).toISOString(), total_requests: 1000, "2xx_count": 1000 - bad - 5, "4xx_count": 5, "5xx_count": bad };
});
const logs = Array.from({ length: 10 }, (_, i) => ({
  id: `l${i}`, timestamp: new Date(NOW - i * M).toISOString(), event_message: "503",
  metadata: [{ status_code: 503, method: "GET", path: i < 8 ? `/rest/v1/orders/${100 + i}` : "/auth/v1/token", response_time_ms: 9000 }],
}));

function provider(opts: { failRows?: boolean } = {}): SupabaseProvider {
  return {
    supabase: {
      get: async (path: string) => {
        if (path.endsWith("usage.api-requests-count")) { if (opts.failRows) throw new Error("HTTP 503"); return { result: rows }; }
        if (path.endsWith("logs.all")) return { result: logs };
        if (path.endsWith("functions.combined-stats")) return { result: [] };
        if (path.endsWith("/functions")) return [];
        throw new Error(path);
      },
    },
  } as unknown as SupabaseProvider;
}

const series = (hi: number, lo: number): Point[] =>
  Array.from({ length: 120 }, (_, i) => ({ t: NOW - 120 * M + i * M, v: NOW - 120 * M + i * M >= ONSET + 2 * M ? hi : lo }));
const edge: EdgeSignalSource = {
  statusSeries: async () => ({
    total: series(1000, 1000), edge5xx: series(40, 0), origin5xx: series(40, 0), edgeOnly5xx: series(0, 0),
    totalRequests: 0, total5xx: 0, byStatus: {}, top5xxColos: [], top5xxCountries: [], top5xxPaths: [],
  }),
  rayLookup: async () => [],
};
const apm: ApmSignalSource = {
  errorSeries: async () => ({ errors: series(30, 0), hits: series(1000, 1000), totalErrors: 0, totalHits: 0, queries: { errors: "e", hits: "h" } }),
  findTraces: async () => [],
};

const ctx = (extras: Record<string, unknown>, p = provider()): ToolContext<SupabaseProvider> => ({
  provider: p, clock: { now: () => NOW }, env: { HUGR_USD_PER_REQUEST: "0.01" },
  extras: { fingerprintStore: new InMemoryFingerprintStore(), ...extras },
} as ToolContext<SupabaseProvider>);
const ARGS = { project_ref: REF, mode: "api_error", time_window_minutes: 120, correlate: { cloudflare_zone_id: "0123456789abcdef0123456789abcdef", datadog_service: "api" } };

describe("supabase_incident_triage — incident protocol", () => {
  it("maps paths to surfaces and parses timestamps", () => {
    expect(surfaceOf("/rest/v1/orders")).toBe("POSTGREST_DB");
    expect(surfaceOf("/functions/v1/x")).toBe("EDGE_FUNCTION");
    expect(surfaceOf("/auth/v1/token")).toBe("AUTH");
    expect(parseTs(1765206000000000)).toBe(1765206000000);
    expect(parseTs(1765206000)).toBe(1765206000000);
  });

  it("happy path: decision with onset, POSTGREST_DB root cause, join, impact, DB commands", async () => {
    const out = await incidentTriageHandler(ARGS as never, ctx({ incidentSources: { edge, apm } }));
    const d = out.hints![0]!;
    expect(d).toMatch(/SERVER_ERROR_INCIDENT since 2026-12-08 14:4\dZ/);
    expect(d).toContain("/rest/v1/orders/:id");
    expect(d).toMatch(/root cause POSTGREST_DB/);
    expect(d).toMatch(/\$\d/);
    expect(out.content).toContain("## SKILL");
    expect(out.content).toContain("supabase inspect db locks");
    const skill = (out as unknown as { skill: { next_actions: { command: string; when: string }[] } }).skill;
    expect(skill.next_actions[0]!.when).toMatch(/80\.0% of sampled 5xx/);
    expect(out.content).not.toMatch(/Degraded[\s\S]*cloudflare_edge.*failed/);
  });

  it("degraded: no cross-system sources → each signal penalized and a close-the-blind-spot action", async () => {
    const out = await incidentTriageHandler({ ...ARGS, correlate: undefined } as never, ctx({}));
    expect(out.content).toMatch(/cloudflare_edge/);
    expect(out.content).toMatch(/datadog_apm/);
    expect(out.content).toMatch(/−0\.15|-0\.15/);
    expect(out.content).toContain("Close the blind spot");
  });

  it("degraded: Datadog source throws → failed outcome, verdict still produced", async () => {
    const broken: ApmSignalSource = { errorSeries: async () => { throw new Error("HTTP 403 forbidden"); }, findTraces: async () => [] };
    const out = await incidentTriageHandler(ARGS as never, ctx({ incidentSources: { edge, apm: broken } }));
    expect(out.content).toMatch(/datadog_apm[^\n]*failed/);
    expect(out.hints![0]).toMatch(/SERVER_ERROR_INCIDENT/);
  });

  it("memory: second identical incident matches the first", async () => {
    const store = new InMemoryFingerprintStore();
    await incidentTriageHandler(ARGS as never, ctx({ incidentSources: { edge, apm }, fingerprintStore: store }));
    const out = await incidentTriageHandler(ARGS as never, ctx({ incidentSources: { edge, apm }, fingerprintStore: store }));
    expect(out.content).toMatch(/Memory[^\n]*(match|seen)/i);
  });

  it("critical call failure still aborts", async () => {
    await expect(incidentTriageHandler(ARGS as never, ctx({}, provider({ failRows: true })))).rejects.toThrow();
  });
});
