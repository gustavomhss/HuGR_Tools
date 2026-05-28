import { vi } from "vitest";
import type { ToolContext } from "@hugr/kernel/tool";
import type { DatadogClient } from "../../src/adapter/client.js";

export function createMockContext(overrides?: Partial<Record<string, unknown>>): ToolContext<DatadogClient> {
  const mockProvider = {
    // Phase 1: Core methods (10)
    queryMetrics: vi.fn().mockResolvedValue({ series: [{ pointlist: [[Date.now(), 100]] }] }),
    searchEvents: vi.fn().mockResolvedValue({ data: [] }),
    getMonitors: vi.fn().mockResolvedValue([]),
    getSLOs: vi.fn().mockResolvedValue({ data: [] }),
    querySpans: vi.fn().mockResolvedValue({ data: [] }),
    searchLogs: vi.fn().mockResolvedValue({ data: [] }),
    getServiceCatalog: vi.fn().mockResolvedValue({ data: [] }),
    getIncidents: vi.fn().mockResolvedValue({ data: [] }),
    getDORAMetrics: vi.fn().mockResolvedValue({ data: { attributes: { count: 0 } } }),
    getUsageMetering: vi.fn().mockResolvedValue({ data: [] }),
    // Phase 2: APM methods (7)
    getApmServices: vi.fn().mockResolvedValue({ data: [] }),
    searchSpansAdvanced: vi.fn().mockResolvedValue({ data: [], meta: {} }),
    aggregateSpans: vi.fn().mockResolvedValue({ data: { buckets: [] } }),
    listSpansMetrics: vi.fn().mockResolvedValue({ data: [] }),
    getSpansMetric: vi.fn().mockResolvedValue({ data: {} }),
    listRetentionFilters: vi.fn().mockResolvedValue({ data: [] }),
    getRetentionFilter: vi.fn().mockResolvedValue({ data: {} }),
    // Phase 2: Logs methods (21)
    searchLogsAdvanced: vi.fn().mockResolvedValue({ data: [], meta: {} }),
    aggregateLogs: vi.fn().mockResolvedValue({ data: { buckets: [] } }),
    getLogArchiveOrder: vi.fn().mockResolvedValue({ archive_ids: [] }),
    listLogArchives: vi.fn().mockResolvedValue({ data: [] }),
    getLogArchive: vi.fn().mockResolvedValue({ data: {} }),
    listLogArchiveRoles: vi.fn().mockResolvedValue({ data: [] }),
    listLogMetrics: vi.fn().mockResolvedValue({ data: [] }),
    getLogMetric: vi.fn().mockResolvedValue({ data: {} }),
    listLogCustomDestinations: vi.fn().mockResolvedValue({ data: [] }),
    getLogCustomDestination: vi.fn().mockResolvedValue({ data: {} }),
    listLogRestrictionQueries: vi.fn().mockResolvedValue({ data: [] }),
    getLogRestrictionQuery: vi.fn().mockResolvedValue({ data: {} }),
    listLogRestrictionQueryRoles: vi.fn().mockResolvedValue({ data: [] }),
    getLogRoleRestrictionQuery: vi.fn().mockResolvedValue({ data: [] }),
    getLogUserRestrictionQueries: vi.fn().mockResolvedValue({ data: [] }),
    getLogIndexOrder: vi.fn().mockResolvedValue({ index_names: [] }),
    listLogIndexes: vi.fn().mockResolvedValue({ indexes: [] }),
    getLogIndex: vi.fn().mockResolvedValue({}),
    getLogPipelineOrder: vi.fn().mockResolvedValue({ pipeline_ids: [] }),
    listLogPipelines: vi.fn().mockResolvedValue([]),
    getLogPipeline: vi.fn().mockResolvedValue({}),
    // Phase 2: Monitors methods (21)
    searchMonitors: vi.fn().mockResolvedValue({ monitors: [], metadata: {} }),
    searchMonitorGroups: vi.fn().mockResolvedValue({ groups: [], metadata: {} }),
    getMonitor: vi.fn().mockResolvedValue({}),
    checkCanDeleteMonitor: vi.fn().mockResolvedValue({ data: { ok: [], errors: {} } }),
    listMonitorNotificationRules: vi.fn().mockResolvedValue({ data: [] }),
    getMonitorNotificationRule: vi.fn().mockResolvedValue({ data: {} }),
    listMonitorConfigPolicies: vi.fn().mockResolvedValue({ data: [] }),
    getMonitorConfigPolicy: vi.fn().mockResolvedValue({ data: {} }),
    listMonitorTemplates: vi.fn().mockResolvedValue({ data: [] }),
    getMonitorTemplate: vi.fn().mockResolvedValue({ data: {} }),
    listDowntimes: vi.fn().mockResolvedValue({ data: [] }),
    getDowntime: vi.fn().mockResolvedValue({ data: {} }),
    searchSLOs: vi.fn().mockResolvedValue({ data: { slos: [] } }),
    getSLO: vi.fn().mockResolvedValue({ data: {} }),
    getSLOHistory: vi.fn().mockResolvedValue({ data: {} }),
    getSLOStatus: vi.fn().mockResolvedValue({ data: {} }),
    checkCanDeleteSLO: vi.fn().mockResolvedValue({ data: { ok: [], errors: {} } }),
    listSLOCorrections: vi.fn().mockResolvedValue({ data: [] }),
    getSLOCorrection: vi.fn().mockResolvedValue({ data: {} }),
    getSLOCorrections: vi.fn().mockResolvedValue({ data: [] }),
    getMonitorDowntimes: vi.fn().mockResolvedValue({ data: [] }),
    // Phase 2: SLO Reports (1)
    getSLOReportStatus: vi.fn().mockResolvedValue({ data: { status: "completed" } }),
  } as unknown as DatadogClient;

  return {
    user: { id: "test-user", plan: "pro", scopes: ["hugr:tools"] },
    provider: mockProvider,
    clock: { now: () => Date.now() },
    extras: undefined,
    ...overrides,
  } as unknown as ToolContext<DatadogClient>;
}
