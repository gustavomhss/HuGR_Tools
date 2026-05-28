import { vi } from "vitest";
import type { ToolContext } from "@hugr/kernel/tool";
import type { DatadogClient } from "../../src/adapter/client.js";

export function createMockContext(): ToolContext<DatadogClient> {
  return {
    user: { id: "test-user", plan: "pro", scopes: ["hugr:tools"] },
    clock: { now: () => Date.now() },
    provider: {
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
    } as unknown as DatadogClient,
  };
}
