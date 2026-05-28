import { vi } from "vitest";
import type { ToolContext } from "../../src/server.js";

export function createMockContext(overrides?: Partial<Record<string, unknown>>): ToolContext {
  return {
    user: { id: "test-user", email: "test@test.com", tier: "pro", apiKey: "a".repeat(32), appKey: "b".repeat(40) },
    subscription: { tier: "pro", callsRemaining: 100, validUntil: Date.now() + 86400000 },
    datadog: {
      // Monitor methods
      searchMonitors: vi.fn().mockResolvedValue({ monitors: [] }),
      searchMonitorGroups: vi.fn().mockResolvedValue({ groups: [] }),
      getMonitor: vi.fn().mockResolvedValue({}),
      checkCanDeleteMonitor: vi.fn().mockResolvedValue({ data: { ok: [], errors: {} } }),
      listMonitorNotificationRules: vi.fn().mockResolvedValue({ data: [] }),
      getMonitorNotificationRule: vi.fn().mockResolvedValue({ data: {} }),
      listMonitorConfigPolicies: vi.fn().mockResolvedValue({ data: [] }),
      getMonitorConfigPolicy: vi.fn().mockResolvedValue({ data: {} }),
      listMonitorTemplates: vi.fn().mockResolvedValue({ data: [] }),
      getMonitorTemplate: vi.fn().mockResolvedValue({ data: {} }),
      // Downtime methods
      listDowntimes: vi.fn().mockResolvedValue({ data: [] }),
      getDowntime: vi.fn().mockResolvedValue({ data: {} }),
      getMonitorDowntimes: vi.fn().mockResolvedValue({ data: [] }),
      // SLO methods
      searchSLOs: vi.fn().mockResolvedValue({ data: { attributes: { slos: [] } } }),
      getSLO: vi.fn().mockResolvedValue({ data: {} }),
      getSLOHistory: vi.fn().mockResolvedValue({ data: {} }),
      getSLOStatus: vi.fn().mockResolvedValue({ data: {} }),
      checkCanDeleteSLO: vi.fn().mockResolvedValue({ data: { ok: [], errors: {} } }),
      getSLOCorrections: vi.fn().mockResolvedValue({ data: [] }),
      getSLOCorrection: vi.fn().mockResolvedValue({ data: {} }),
      listSLOCorrections: vi.fn().mockResolvedValue({ data: [] }),
      getSLOReportStatus: vi.fn().mockResolvedValue({ data: {} }),
    } as unknown as ToolContext["datadog"],
    cache: { get: vi.fn(), set: vi.fn(), setForApi: vi.fn(), getForApi: vi.fn() } as unknown as ToolContext["cache"],
    idResolver: { register: vi.fn(), resolve: vi.fn((id: string) => id), resolveInText: vi.fn((text: string) => text) } as unknown as ToolContext["idResolver"],
    ...overrides,
  } as unknown as ToolContext;
}
