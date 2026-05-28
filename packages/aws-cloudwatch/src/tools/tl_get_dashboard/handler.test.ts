import { describe, it, expect, vi, afterEach } from "vitest";
import { getDashboardHandler } from "./handler.js";

vi.mock("@aws-sdk/client-cloudwatch", () => ({
  CloudWatchClient: vi.fn(function() {}),
  GetDashboardCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return {
    provider: {
      metrics: { send: vi.fn() },
      logs: { send: vi.fn() },
    },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("getDashboardHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns dashboard with widget details", async () => {
    const ctx = makeCtx();
    ctx.provider.metrics.send.mockResolvedValueOnce({
      DashboardName: "prod-overview",
      DashboardBody: JSON.stringify({
        widgets: [
          { type: "metric", properties: { title: "CPU Usage", metrics: [["AWS/EC2", "CPUUtilization"]] } },
          { type: "metric", properties: { title: "Memory", metrics: [["Custom", "MemUsed"]] } },
          { type: "text", properties: { title: "Notes", markdown: "some text" } },
        ],
      }),
    });

    const result = await getDashboardHandler({ dashboard_name: "prod-overview" }, ctx);
    expect(result.content).toContain("prod-overview");
    expect(result.content).toContain("CPU Usage");
    expect(result.content).toContain("metric: 2");
    expect(result.content).toContain("text: 1");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("validates dashboard_name is required", async () => {
    const ctx = makeCtx();
    await expect(getDashboardHandler({}, ctx)).rejects.toThrow("Dashboard name");
  });

  it("throws when no body returned", async () => {
    const ctx = makeCtx();
    ctx.provider.metrics.send.mockResolvedValueOnce({ DashboardName: "test" });
    await expect(getDashboardHandler({ dashboard_name: "test" }, ctx)).rejects.toThrow("No data found");
  });
});
