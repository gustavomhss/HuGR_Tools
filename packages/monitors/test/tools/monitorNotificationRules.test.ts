import { describe, it, expect, vi } from "vitest";
import { monitorNotificationRulesHandler } from "../../src/tools/monitorNotificationRules.js";
import { createMockContext } from "./testHelpers.js";

describe("monitor_notification_rules", () => {
  it("returns CSV with notification rules", async () => {
    const ctx = createMockContext();
    (ctx.provider.listMonitorNotificationRules as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { id: "rule-1", attributes: { name: "PagerDuty Alerts", filter: { tags: ["severity:critical"] }, recipients: ["@pagerduty-team"], created_at: "2024-01-15T08:00:00Z" } },
        { id: "rule-2", attributes: { name: "Slack Warnings", filter: { tags: ["severity:warn"] }, recipients: ["@slack-alerts"], created_at: "2024-02-01T09:00:00Z" } },
      ],
    });

    const result = await monitorNotificationRulesHandler({ detail: "concise" }, ctx);

    expect(result.content).toContain("id,name,filter,recipients,created");
    expect(result.content).toContain("PagerDuty Alerts");
    expect(result.content).toContain("Slack Warnings");
    expect(result.hints).toContain("2 notification rules configured");
  });

  it("handles empty rules list (valid state)", async () => {
    const ctx = createMockContext();
    (ctx.provider.listMonitorNotificationRules as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    const result = await monitorNotificationRulesHandler({ detail: "concise" }, ctx);

    expect(result.hints).toContain("0 notification rules configured");
  });

  it("truncates to 10 rows in concise mode", async () => {
    const ctx = createMockContext();
    const rules = Array.from({ length: 15 }, (_, i) => ({
      id: `rule-${i}`, attributes: { name: `Rule ${i}`, filter: { tags: [] }, recipients: [], created_at: "" },
    }));
    (ctx.provider.listMonitorNotificationRules as ReturnType<typeof vi.fn>).mockResolvedValue({ data: rules });

    const result = await monitorNotificationRulesHandler({ detail: "concise" }, ctx);

    expect(result.hints).toContain("Showing 10 of 15 notification rules configured");
  });
});
