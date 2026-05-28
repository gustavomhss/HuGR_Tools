import { vi } from "vitest";
import type { ToolContext } from "@hugr/kernel/tool";
import type { DatadogClient } from "../../src/adapter/client.js";

export function createMockContext(overrides?: Partial<Record<string, unknown>>): ToolContext<DatadogClient> {
  const mockProvider = {
    // APM methods (7)
    getApmServices: vi.fn().mockResolvedValue({ data: [] }),
    searchSpansAdvanced: vi.fn().mockResolvedValue({ data: [], meta: {} }),
    aggregateSpans: vi.fn().mockResolvedValue({ data: { buckets: [] } }),
    listSpansMetrics: vi.fn().mockResolvedValue({ data: [] }),
    getSpansMetric: vi.fn().mockResolvedValue({ data: {} }),
    listRetentionFilters: vi.fn().mockResolvedValue({ data: [] }),
    getRetentionFilter: vi.fn().mockResolvedValue({ data: {} }),
    // Core methods used by some tools
    queryMetrics: vi.fn().mockResolvedValue({ series: [{ pointlist: [[Date.now(), 100]] }] }),
  } as unknown as DatadogClient;

  return {
    user: { id: "test-user", plan: "pro", scopes: ["hugr:tools"] },
    provider: mockProvider,
    clock: { now: () => Date.now() },
    extras: undefined,
    ...overrides,
  } as unknown as ToolContext<DatadogClient>;
}
