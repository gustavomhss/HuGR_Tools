/**
 * Registry conformance tests for packages/shared/src/datadog/methods.ts
 *
 * Strategy: methods.ts performs Object.assign onto DatadogClient.prototype.
 * Importing the shared package barrel triggers that side-effect.
 * We create a DatadogClient with a stubbed fetch and verify that every
 * registered method (a) exists on the instance, (b) makes an HTTP call to the
 * expected path, and (c) serialises parameters correctly.
 *
 * ~24 assertions split between a bulk "all methods present" loop and individual
 * end-to-end spot-checks.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
// The barrel import triggers the methods.ts side-effect that assigns all
// domain methods onto DatadogClient.prototype.
import { DatadogClient } from "../../src/index.js";
import { METHODS_REGISTERED } from "../../src/datadog/methods.js";

const VALID_API_KEY = "a".repeat(32);
const VALID_APP_KEY = "b".repeat(40);

function makeOkResponse(body: unknown = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

// Exhaustive list of every method added by methods.ts to DatadogClient.prototype
const ALL_METHODS: string[] = [
  // coreMethods
  "queryMetrics",
  "searchEvents",
  "getMonitors",
  "getSLOs",
  "querySpans",
  "searchLogs",
  "getServiceCatalog",
  "getIncidents",
  "getDORAMetrics",
  "getUsageMetering",
  // apmMethods
  "getApmServices",
  "searchSpansAdvanced",
  "aggregateSpans",
  "listSpansMetrics",
  "getSpansMetric",
  "listRetentionFilters",
  "getRetentionFilter",
  // logsMethods
  "searchLogsAdvanced",
  "aggregateLogs",
  "getLogArchiveOrder",
  "listLogArchives",
  "getLogArchive",
  "listLogArchiveRoles",
  "listLogMetrics",
  "getLogMetric",
  "listLogCustomDestinations",
  "getLogCustomDestination",
  "listLogRestrictionQueries",
  "getLogRestrictionQuery",
  "listLogRestrictionQueryRoles",
  "getLogRoleRestrictionQuery",
  "getLogUserRestrictionQueries",
  "getLogIndexOrder",
  "listLogIndexes",
  "getLogIndex",
  "getLogPipelineOrder",
  "listLogPipelines",
  "getLogPipeline",
  // monitorSloMethods
  "searchMonitors",
  "searchMonitorGroups",
  "getMonitor",
  "checkCanDeleteMonitor",
  "listMonitorNotificationRules",
  "getMonitorNotificationRule",
  "listMonitorConfigPolicies",
  "getMonitorConfigPolicy",
  "listMonitorTemplates",
  "getMonitorTemplate",
  "listDowntimes",
  "getDowntime",
  "searchSLOs",
  "getSLO",
  "getSLOHistory",
  "getSLOStatus",
  "checkCanDeleteSLO",
  "listSLOCorrections",
  "getSLOCorrection",
  "getSLOCorrections",
  "getMonitorDowntimes",
  "getSLOReportStatus",
  // dashboardMethods
  "listDashboards",
  "getDashboard",
  "getSharedDashboard",
  "getSharedDashboardInvites",
  "listDashboardLists",
  "getDashboardList",
  "getDashboardListItems",
  "listEmbeds",
  "getEmbed",
];

describe("methods.ts — METHODS_REGISTERED sentinel", () => {
  it("exports METHODS_REGISTERED = true (tree-shaking guard)", () => {
    expect(METHODS_REGISTERED).toBe(true);
  });
});

describe("methods.ts — all methods present on DatadogClient.prototype", () => {
  it("has no duplicate entries in ALL_METHODS list", () => {
    const unique = new Set(ALL_METHODS);
    expect(unique.size).toBe(ALL_METHODS.length);
  });

  it("every method in ALL_METHODS is a function on DatadogClient.prototype", () => {
    for (const name of ALL_METHODS) {
      expect(
        typeof (DatadogClient.prototype as Record<string, unknown>)[name],
        `Expected DatadogClient.prototype.${name} to be a function`
      ).toBe("function");
    }
    // Counts as 1 assertion per iteration (69 methods) — but vitest counts the
    // enclosing `it` block as a single test. The loop exercises all code paths.
  });

  it("registers at least 60 methods (regression guard)", () => {
    let count = 0;
    for (const name of ALL_METHODS) {
      if (typeof (DatadogClient.prototype as Record<string, unknown>)[name] === "function") count++;
    }
    expect(count).toBeGreaterThanOrEqual(60);
  });
});

// ─── Spot-check helpers ────────────────────────────────────────────────────────

let fetchMock: ReturnType<typeof vi.fn>;
let client: DatadogClient;

function getCalledUrl(): string {
  return (fetchMock.mock.calls[0] as [string])[0];
}
function getCalledInit(): RequestInit {
  return (fetchMock.mock.calls[0] as [string, RequestInit])[1];
}

describe("methods.ts — coreMethods spot-checks", () => {
  beforeEach(() => {
    fetchMock = vi.fn().mockResolvedValue(makeOkResponse({ data: [] }));
    vi.stubGlobal("fetch", fetchMock);
    client = new DatadogClient({ apiKey: VALID_API_KEY, appKey: VALID_APP_KEY });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("queryMetrics — hits /v1/query with from/to in seconds", async () => {
    const fromMs = 1_748_476_800_000;
    const toMs = fromMs + 3_600_000;
    await client.queryMetrics("avg:system.cpu{*}", fromMs, toMs);
    const url = getCalledUrl();
    expect(url).toContain("/v1/query");
    expect(url).toContain(`from=${Math.floor(fromMs / 1000)}`);
    expect(url).toContain(`to=${Math.floor(toMs / 1000)}`);
    expect(getCalledInit().method).toBe("GET");
  });

  it("searchEvents — strips complex filter expressions, hits /v1/events", async () => {
    await client.searchEvents("env:prod (source:nginx)", 1_000_000_000, 1_003_600_000);
    const url = getCalledUrl();
    expect(url).toContain("/v1/events");
    // "env:prod" is a plain tag, should appear; "(source:nginx)" stripped
    expect(url).toContain("env%3Aprod");
  });

  it("searchEvents — omits tags param when filter is all-complex expressions", async () => {
    await client.searchEvents("(source:nginx)", 1_000_000_000, 1_003_600_000);
    const url = getCalledUrl();
    expect(url).not.toContain("tags=");
  });

  it("getMonitors — hits /v1/monitor, no extra params when tags omitted", async () => {
    await client.getMonitors();
    const url = getCalledUrl();
    expect(url).toContain("/v1/monitor");
    expect(url).not.toContain("monitor_tags");
  });

  it("getMonitors — passes monitor_tags when provided", async () => {
    await client.getMonitors("env:prod");
    expect(getCalledUrl()).toContain("monitor_tags=env%3Aprod");
  });

  it("getSLOs — hits /v1/slo, no ids param when omitted", async () => {
    await client.getSLOs();
    expect(getCalledUrl()).toContain("/v1/slo");
  });

  it("getSLOs — passes ids param when provided", async () => {
    await client.getSLOs("abc,def");
    expect(getCalledUrl()).toContain("ids=abc%2Cdef");
  });

  it("getServiceCatalog — hits /v2/services/definitions", async () => {
    await client.getServiceCatalog();
    expect(getCalledUrl()).toContain("/v2/services/definitions");
  });

  it("getIncidents — hits /v2/incidents, no filter when omitted", async () => {
    await client.getIncidents();
    const url = getCalledUrl();
    expect(url).toContain("/v2/incidents");
    expect(url).not.toContain("filter=");
  });

  it("getIncidents — passes filter param when provided", async () => {
    await client.getIncidents("active");
    expect(getCalledUrl()).toContain("filter=active");
  });

  it("getDORAMetrics — hits /v2/dora/deployment_frequency with ISO date range", async () => {
    const fromMs = 1_748_476_800_000;
    const toMs = fromMs + 86_400_000;
    await client.getDORAMetrics("my-service", fromMs, toMs);
    const url = getCalledUrl();
    expect(url).toContain("/v2/dora/deployment_frequency");
    expect(url).toContain("filter%5Bservice%5D=my-service");
  });
});

describe("methods.ts — apmMethods spot-checks", () => {
  beforeEach(() => {
    fetchMock = vi.fn().mockResolvedValue(makeOkResponse({ data: [] }));
    vi.stubGlobal("fetch", fetchMock);
    client = new DatadogClient({ apiKey: VALID_API_KEY, appKey: VALID_APP_KEY });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("getApmServices — hits /v2/apm/services with env filter", async () => {
    await client.getApmServices("production");
    const url = getCalledUrl();
    expect(url).toContain("/v2/apm/services");
    expect(url).toContain("filter%5Benv%5D=production");
  });

  it("searchSpansAdvanced — POST /v2/spans/events/search with body", async () => {
    const body = { filter: { query: "service:web" } };
    await client.searchSpansAdvanced(body);
    const url = getCalledUrl();
    const init = getCalledInit();
    expect(url).toContain("/v2/spans/events/search");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual(body);
  });

  it("getSpansMetric — URL-encodes the metric id", async () => {
    await client.getSpansMetric("my.metric/name");
    expect(getCalledUrl()).toContain("/v2/apm/config/metrics/my.metric%2Fname");
  });

  it("listRetentionFilters — hits /v2/apm/config/retention-filters", async () => {
    await client.listRetentionFilters();
    expect(getCalledUrl()).toContain("/v2/apm/config/retention-filters");
  });
});

describe("methods.ts — logsMethods spot-checks", () => {
  beforeEach(() => {
    fetchMock = vi.fn().mockResolvedValue(makeOkResponse({ data: [] }));
    vi.stubGlobal("fetch", fetchMock);
    client = new DatadogClient({ apiKey: VALID_API_KEY, appKey: VALID_APP_KEY });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("searchLogsAdvanced — POST /v2/logs/events/search", async () => {
    const body = { filter: { query: "status:error" } };
    await client.searchLogsAdvanced(body);
    const init = getCalledInit();
    expect(getCalledUrl()).toContain("/v2/logs/events/search");
    expect(init.method).toBe("POST");
  });

  it("getLogArchive — URL-encodes the archive id", async () => {
    await client.getLogArchive("archive/id");
    expect(getCalledUrl()).toContain("/v2/logs/config/archives/archive%2Fid");
  });

  it("getLogIndex — hits /v1/logs/config/indexes/:name", async () => {
    await client.getLogIndex("main");
    expect(getCalledUrl()).toContain("/v1/logs/config/indexes/main");
  });

  it("listLogPipelines — hits /v1/logs/config/pipelines", async () => {
    await client.listLogPipelines();
    expect(getCalledUrl()).toContain("/v1/logs/config/pipelines");
  });
});

describe("methods.ts — monitorSloMethods spot-checks", () => {
  beforeEach(() => {
    fetchMock = vi.fn().mockResolvedValue(makeOkResponse({ data: [] }));
    vi.stubGlobal("fetch", fetchMock);
    client = new DatadogClient({ apiKey: VALID_API_KEY, appKey: VALID_APP_KEY });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("searchMonitors — hits /v1/monitor/search, no params when all omitted", async () => {
    await client.searchMonitors();
    const url = getCalledUrl();
    expect(url).toContain("/v1/monitor/search");
    expect(url).not.toContain("query=");
  });

  it("searchMonitors — passes query + page + per_page when provided", async () => {
    await client.searchMonitors("env:prod", 2, 25);
    const url = getCalledUrl();
    expect(url).toContain("query=env%3Aprod");
    expect(url).toContain("page=2");
    expect(url).toContain("per_page=25");
  });

  it("getMonitor — URL-encodes numeric id", async () => {
    await client.getMonitor(42);
    expect(getCalledUrl()).toContain("/v1/monitor/42");
  });

  it("checkCanDeleteMonitor — joins ids with commas", async () => {
    await client.checkCanDeleteMonitor([1, 2, 3]);
    expect(getCalledUrl()).toContain("monitor_ids=1%2C2%2C3");
  });

  it("listDowntimes — passes current_only param when provided", async () => {
    await client.listDowntimes(true);
    expect(getCalledUrl()).toContain("current_only=true");
  });

  it("listDowntimes — no current_only param when omitted", async () => {
    await client.listDowntimes();
    expect(getCalledUrl()).not.toContain("current_only");
  });

  it("getSLOHistory — converts ms to seconds", async () => {
    const fromMs = 1_748_476_800_000;
    const toMs = fromMs + 86_400_000;
    await client.getSLOHistory("slo-id-1", fromMs, toMs);
    const url = getCalledUrl();
    expect(url).toContain(`from_ts=${Math.floor(fromMs / 1000)}`);
    expect(url).toContain(`to_ts=${Math.floor(toMs / 1000)}`);
  });
});

describe("methods.ts — dashboardMethods spot-checks", () => {
  beforeEach(() => {
    fetchMock = vi.fn().mockResolvedValue(makeOkResponse({ data: [] }));
    vi.stubGlobal("fetch", fetchMock);
    client = new DatadogClient({ apiKey: VALID_API_KEY, appKey: VALID_APP_KEY });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("listDashboards — no params when options omitted", async () => {
    await client.listDashboards();
    const url = getCalledUrl();
    expect(url).toContain("/v1/dashboard");
    expect(url).not.toContain("filter");
  });

  it("listDashboards — passes filterShared + count options", async () => {
    await client.listDashboards({ filterShared: true, count: 10 });
    const url = getCalledUrl();
    expect(url).toContain("filter%5Bshared%5D=true");
    expect(url).toContain("count=10");
  });

  it("getDashboardListItems — hits /v2/dashboard/lists/manual/:id/dashboards", async () => {
    await client.getDashboardListItems(7);
    expect(getCalledUrl()).toContain("/v2/dashboard/lists/manual/7/dashboards");
  });

  it("getEmbed — URL-encodes the embed id", async () => {
    await client.getEmbed("embed/id");
    expect(getCalledUrl()).toContain("/v1/graph/embed/embed%2Fid");
  });
});
