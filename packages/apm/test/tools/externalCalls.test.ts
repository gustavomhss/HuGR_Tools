import { describe, it, expect, vi } from "vitest";
import { externalCallsHandler } from "../../src/tools/externalCalls.js";
import { createMockContext } from "./testHelpers.js";

describe("external_calls", () => {
  it("returns CSV with external hosts sorted by request count", async () => {
    const ctx = createMockContext();
    (ctx.provider.aggregateSpans as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({
        data: {
          buckets: [
            { by: { "@http.url_details.host": "api.stripe.com" }, computes: { c0: 500, c1: 30_000_000 } },
            { by: { "@http.url_details.host": "api.twilio.com" }, computes: { c0: 200, c1: 80_000_000 } },
          ],
        },
      })
      .mockResolvedValueOnce({
        data: {
          buckets: [
            { by: { "@http.url_details.host": "api.stripe.com" }, computes: { c0: 50 } },
            { by: { "@http.url_details.host": "api.twilio.com" }, computes: { c0: 20 } },
          ],
        },
      });

    const result = await externalCallsHandler(
      { service: "web", timeframe: "1h", environment: "production" },
      ctx,
    );

    expect(result.content).toContain("host,requests,avg_latency_ms,error_rate_pct");
    expect(result.content).toContain("api.stripe.com");
    expect(result.content).toContain("api.twilio.com");
    // error_rate_pct: api.stripe.com = 50/500*100 = 10.0, api.twilio.com = 20/200*100 = 10.0
    expect(result.content).toContain("10.0");
    expect(result.content).not.toContain("N/A");
    expect(result.hints).toContain("2 external hosts called");
  });

  it("throws noDataError when no buckets", async () => {
    const ctx = createMockContext();
    (ctx.provider.aggregateSpans as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({ data: { buckets: [] } })
      .mockResolvedValueOnce({ data: { buckets: [] } });

    await expect(
      externalCallsHandler({ service: "web", timeframe: "1h", environment: "production" }, ctx),
    ).rejects.toThrow("No data found");
  });

  it("reports slowest host in hints", async () => {
    const ctx = createMockContext();
    (ctx.provider.aggregateSpans as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({
        data: {
          buckets: [
            { by: { "@http.url_details.host": "fast.com" }, computes: { c0: 100, c1: 5_000_000 } },
            { by: { "@http.url_details.host": "slow.io" }, computes: { c0: 50, c1: 200_000_000 } },
          ],
        },
      })
      .mockResolvedValueOnce({
        data: {
          buckets: [
            { by: { "@http.url_details.host": "fast.com" }, computes: { c0: 2 } },
          ],
        },
      });

    const result = await externalCallsHandler(
      { service: "web", timeframe: "1h", environment: "production" },
      ctx,
    );

    expect(result.hints.some((h) => h.includes("Slowest") && h.includes("slow.io"))).toBe(true);
  });
});
