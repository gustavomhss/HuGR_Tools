import { vi } from "vitest";
import type { ToolContext } from "../../src/server.js";

export function createMockContext(overrides?: Partial<Record<string, unknown>>): ToolContext {
  return {
    user: { id: "test-user", email: "test@test.com", tier: "pro", apiKey: "a".repeat(32), appKey: "b".repeat(40) },
    subscription: { tier: "pro", callsRemaining: 100, validUntil: Date.now() + 86400000 },
    datadog: {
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
    } as unknown as ToolContext["datadog"],
    cache: { get: vi.fn(), set: vi.fn(), setForApi: vi.fn(), getForApi: vi.fn() } as unknown as ToolContext["cache"],
    idResolver: { register: vi.fn(), resolve: vi.fn((id: string) => id), resolveInText: vi.fn((text: string) => text) } as unknown as ToolContext["idResolver"],
    ...overrides,
  } as unknown as ToolContext;
}
