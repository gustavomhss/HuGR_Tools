import { vi } from "vitest";
import type { ToolContext } from "../../src/server.js";

export function createMockContext(overrides?: Partial<Record<string, unknown>>): ToolContext {
  return {
    user: { id: "test-user", email: "test@test.com", tier: "pro", apiKey: "a".repeat(32), appKey: "b".repeat(40) },
    subscription: { tier: "pro", callsRemaining: 100, validUntil: Date.now() + 86400000 },
    datadog: {
      // POST methods — search/aggregate (2)
      searchLogsAdvanced: vi.fn().mockResolvedValue({ data: [], meta: {} }),
      aggregateLogs: vi.fn().mockResolvedValue({ data: { buckets: [] } }),
      // GET methods — list/config (13)
      getLogArchiveOrder: vi.fn().mockResolvedValue({ data: { attributes: { archive_ids: [] } } }),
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
      // v1 endpoints (6)
      getLogIndexOrder: vi.fn().mockResolvedValue({ index_names: [] }),
      listLogIndexes: vi.fn().mockResolvedValue({ indexes: [] }),
      getLogIndex: vi.fn().mockResolvedValue({}),
      getLogPipelineOrder: vi.fn().mockResolvedValue({ pipeline_ids: [] }),
      listLogPipelines: vi.fn().mockResolvedValue([]),
      getLogPipeline: vi.fn().mockResolvedValue({}),
    } as unknown as ToolContext["datadog"],
    cache: { get: vi.fn(), set: vi.fn(), setForApi: vi.fn(), getForApi: vi.fn() } as unknown as ToolContext["cache"],
    idResolver: { register: vi.fn(), resolve: vi.fn((id: string) => id), resolveInText: vi.fn((text: string) => text) } as unknown as ToolContext["idResolver"],
    ...overrides,
  } as unknown as ToolContext;
}
