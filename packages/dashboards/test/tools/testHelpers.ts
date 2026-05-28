import { vi } from "vitest";
import type { ToolContext } from "@hugr/kernel/tool";
import type { DatadogClient } from "../../src/adapter/client.js";

export function createMockContext(overrides?: Partial<Record<string, unknown>>): ToolContext<DatadogClient> {
  return {
    user: { id: "test-user", plan: "pro", scopes: ["hugr:tools"], extras: {} },
    clock: { now: () => Date.now() },
    provider: {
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
    } as unknown as DatadogClient,
    ...overrides,
  } as unknown as ToolContext<DatadogClient>;
}
