import { vi } from "vitest";
import type { ToolContext } from "../../src/server.js";

export function createMockContext(overrides?: Partial<Record<string, unknown>>): ToolContext {
  return {
    user: { id: "test-user", email: "test@test.com", tier: "pro", apiKey: "a".repeat(32), appKey: "b".repeat(40) },
    subscription: { tier: "pro", callsRemaining: 100, validUntil: Date.now() + 86400000 },
    datadog: {
      // Dashboard methods
      listDashboards: vi.fn().mockResolvedValue({ dashboards: [] }),
      getDashboard: vi.fn().mockResolvedValue({}),
      getSharedDashboard: vi.fn().mockResolvedValue({}),
      getSharedDashboardInvites: vi.fn().mockResolvedValue({ data: [] }),
      listDashboardLists: vi.fn().mockResolvedValue({ dashboard_lists: [] }),
      getDashboardList: vi.fn().mockResolvedValue({}),
      getDashboardListItems: vi.fn().mockResolvedValue({ dashboards: [] }),
      listEmbeds: vi.fn().mockResolvedValue({ embedded_graphs: [] }),
      getEmbed: vi.fn().mockResolvedValue({}),
    } as unknown as ToolContext["datadog"],
    cache: { get: vi.fn(), set: vi.fn(), setForApi: vi.fn(), getForApi: vi.fn() } as unknown as ToolContext["cache"],
    idResolver: { register: vi.fn(), resolve: vi.fn((id: string) => id), resolveInText: vi.fn((text: string) => text) } as unknown as ToolContext["idResolver"],
    ...overrides,
  } as unknown as ToolContext;
}
