import { describe, it, expect, vi } from "vitest";
import { monitorConfigPoliciesHandler } from "../../src/tools/monitorConfigPolicies.js";
import { createMockContext } from "./testHelpers.js";

describe("monitor_config_policies", () => {
  it("returns CSV with config policies", async () => {
    const ctx = createMockContext();
    (ctx.provider.listMonitorConfigPolicies as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { id: "policy-1", attributes: { policy_type: "tag", policy: { tag_key: "env", tag_value: "production" } } },
      ],
    });

    const result = await monitorConfigPoliciesHandler({ detail: "concise" }, ctx);

    expect(result.content).toContain("id,policy_type,tag_key,tag_value,policy");
    expect(result.content).toContain("policy-1");
    expect(result.hints).toContain("1 configuration policies active");
  });

  it("handles empty policies list (valid state)", async () => {
    const ctx = createMockContext();
    (ctx.provider.listMonitorConfigPolicies as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    const result = await monitorConfigPoliciesHandler({ detail: "concise" }, ctx);

    expect(result.hints).toContain("0 configuration policies active");
  });

  it("truncates to 10 rows in concise mode", async () => {
    const ctx = createMockContext();
    const policies = Array.from({ length: 15 }, (_, i) => ({
      id: `policy-${i}`, attributes: { policy_type: "tag", policy: { tag_key: "env", tag_value: `val-${i}` } },
    }));
    (ctx.provider.listMonitorConfigPolicies as ReturnType<typeof vi.fn>).mockResolvedValue({ data: policies });

    const result = await monitorConfigPoliciesHandler({ detail: "concise" }, ctx);

    expect(result.hints).toContain("Showing 10 of 15 configuration policies active");
  });
});
