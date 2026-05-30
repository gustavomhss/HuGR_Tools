import { describe, it, expect, vi } from "vitest";
import { logFacetsHandler } from "../../src/tools/logFacets.js";
import { createMockContext } from "./testHelpers.js";

describe("log_facets", () => {
  it("returns CSV with facet information", async () => {
    const ctx = createMockContext();
    (ctx.provider.aggregateLogs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        buckets: [
          { by: { "@http.method": "GET" }, computes: { c0: 1000 } },
          { by: { "@http.method": "POST" }, computes: { c0: 500 } },
        ],
      },
    });

    const result = await logFacetsHandler(
      { service: "api", environment: "production", timeframe: "1h", detail: "concise" },
      ctx,
    );

    expect(result.content).toContain("facet,top_values,cardinality");
    expect(result.hints).toContain("10 facets available");
  });

  it("handles empty facets", async () => {
    const ctx = createMockContext();
    // Return data for only 1 facet, empty for the rest
    (ctx.provider.aggregateLogs as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({
        data: {
          buckets: [
            { by: { "@http.method": "GET" }, computes: { c0: 10 } },
          ],
        },
      })
      .mockResolvedValue({ data: { buckets: [] } });

    const result = await logFacetsHandler(
      { service: "api", environment: "production", timeframe: "1h", detail: "concise" },
      ctx,
    );

    expect(result.content).toContain("facet,top_values,cardinality");
    expect(result.hints).toContain("1 facets available");
  });

  it("identifies high cardinality facet", async () => {
    const ctx = createMockContext();
    // First facet (@http.method) — 2 buckets (low cardinality)
    (ctx.provider.aggregateLogs as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({
        data: {
          buckets: [
            { by: { "@http.method": "GET" }, computes: { c0: 500 } },
            { by: { "@http.method": "POST" }, computes: { c0: 200 } },
          ],
        },
      })
      // Second facet (@http.status_code) — 2 buckets
      .mockResolvedValueOnce({
        data: {
          buckets: [
            { by: { "@http.status_code": "200" }, computes: { c0: 800 } },
            { by: { "@http.status_code": "404" }, computes: { c0: 50 } },
          ],
        },
      })
      // Third facet (@http.url) — 7 buckets (high cardinality)
      .mockResolvedValueOnce({
        data: {
          buckets: [
            { by: { "@http.url": "/api/v1/users" }, computes: { c0: 100 } },
            { by: { "@http.url": "/api/v1/orders" }, computes: { c0: 90 } },
            { by: { "@http.url": "/api/v1/products" }, computes: { c0: 80 } },
            { by: { "@http.url": "/api/v1/payments" }, computes: { c0: 70 } },
            { by: { "@http.url": "/api/v1/search" }, computes: { c0: 60 } },
            { by: { "@http.url": "/api/v1/auth" }, computes: { c0: 50 } },
            { by: { "@http.url": "/api/v1/health" }, computes: { c0: 40 } },
          ],
        },
      })
      // Fourth facet (host) — 1 bucket
      .mockResolvedValueOnce({
        data: {
          buckets: [
            { by: { host: "web-01" }, computes: { c0: 1000 } },
          ],
        },
      })
      // Fifth facet (source) — 1 bucket
      .mockResolvedValueOnce({
        data: {
          buckets: [
            { by: { source: "nginx" }, computes: { c0: 900 } },
          ],
        },
      })
      // Sixth facet (status) — 2 buckets
      .mockResolvedValueOnce({
        data: {
          buckets: [
            { by: { status: "info" }, computes: { c0: 700 } },
            { by: { status: "error" }, computes: { c0: 300 } },
          ],
        },
      })
      // Seventh through tenth facets — 1 bucket each
      .mockResolvedValueOnce({ data: { buckets: [{ by: { "@duration": "100" }, computes: { c0: 50 } }] } })
      .mockResolvedValueOnce({ data: { buckets: [{ by: { "@network.client.ip": "10.0.0.1" }, computes: { c0: 30 } }] } })
      .mockResolvedValueOnce({ data: { buckets: [{ by: { service: "api" }, computes: { c0: 900 } }] } })
      .mockResolvedValueOnce({ data: { buckets: [{ by: { "@http.url_details.path": "/api" }, computes: { c0: 200 } }] } });

    const result = await logFacetsHandler(
      { service: "api", environment: "production", timeframe: "1h", detail: "concise" },
      ctx,
    );

    expect(result.hints).toContain("High cardinality: @http.url (7 values)");
  });

  it("throws noDataError when all 10 facets return empty buckets", async () => {
    const ctx = createMockContext();
    // All 10 facet calls return empty buckets
    (ctx.provider.aggregateLogs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { buckets: [] },
    });

    await expect(
      logFacetsHandler(
        { service: "ghost-service", environment: "production", timeframe: "1h", detail: "concise" },
        ctx,
      ),
    ).rejects.toThrow("No data found");

    // Verify all 10 facets were queried
    expect((ctx.provider.aggregateLogs as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(10);
  });

  it("includes environment in query", async () => {
    const ctx = createMockContext();
    // Mock all 10 facet queries
    (ctx.provider.aggregateLogs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { buckets: [{ by: { service: "api" }, computes: { c0: 10 } }] },
    });

    await logFacetsHandler(
      { service: "api", environment: "staging", timeframe: "1h", detail: "concise" },
      ctx,
    );

    // Check first call includes env
    const call = (ctx.provider.aggregateLogs as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(call.filter.query).toContain("env:staging");
  });

  it("escapes DSL injection — OR operator in params.query does not expand scope", async () => {
    const ctx = createMockContext();
    (ctx.provider.aggregateLogs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { buckets: [{ by: { "@http.method": "GET" }, computes: { c0: 10 } }] },
    });

    await logFacetsHandler(
      { service: "api", environment: "production", timeframe: "1h", detail: "concise", query: "error OR debug" },
      ctx,
    );

    const call = (ctx.provider.aggregateLogs as ReturnType<typeof vi.fn>).mock.calls[0][0];
    // The user query must be quoted — not a bare OR clause
    expect(call.filter.query).toContain('"error OR debug"');
    // The DSL-controlled prefix must remain unquoted
    expect(call.filter.query).toContain("service:");
    expect(call.filter.query).toContain("env:");
  });

  it('escapes DSL injection — embedded double quotes in params.query are escaped', async () => {
    const ctx = createMockContext();
    (ctx.provider.aggregateLogs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { buckets: [{ by: { "@http.method": "GET" }, computes: { c0: 10 } }] },
    });

    await logFacetsHandler(
      { service: "api", environment: "production", timeframe: "1h", detail: "concise", query: 'foo "bar"' },
      ctx,
    );

    const call = (ctx.provider.aggregateLogs as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(call.filter.query).toContain('"foo \\"bar\\""');
  });
});
