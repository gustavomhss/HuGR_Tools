import { describe, it, expect, vi } from "vitest";
import { createHealthHandler } from "../../src/mcp/health.js";
import type { HealthResponse } from "../../src/mcp/health.js";

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeRequest(path = "/healthz"): Request {
  return new Request(`https://mcp.example.com${path}`);
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("createHealthHandler", () => {
  it("returns 200 with status=ok for a shallow request", async () => {
    const handler = createHealthHandler({
      name: "test-server",
      version: "1.2.3",
      toolCount: 5,
    });
    const res = await handler(makeRequest("/healthz"));
    expect(res.status).toBe(200);
    const body = await res.json() as HealthResponse;
    expect(body.status).toBe("ok");
    expect(body.server).toBe("test-server");
    expect(body.version).toBe("1.2.3");
    expect(body.toolCount).toBe(5);
  });

  it("includes uptime_s as a non-negative integer", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const start = Date.now();
    vi.advanceTimersByTime(5000);

    const handler = createHealthHandler(
      { name: "s", version: "1.0.0", toolCount: 10 },
      start,
    );
    const res = await handler(makeRequest("/healthz"));
    const body = await res.json() as HealthResponse;
    expect(body.uptime_s).toBe(5);

    vi.useRealTimers();
  });

  it("omits providerPing from shallow response", async () => {
    const handler = createHealthHandler({ name: "s", version: "1.0.0", toolCount: 1 });
    const res = await handler(makeRequest("/healthz"));
    const body = await res.json() as HealthResponse;
    expect(body.providerPing).toBeUndefined();
  });

  it("returns providerPing=ok on deep=1 with successful ping", async () => {
    const ping = vi.fn().mockResolvedValue(undefined);
    const handler = createHealthHandler(
      { name: "s", version: "1.0.0", toolCount: 3, pingProvider: ping },
    );
    const res = await handler(makeRequest("/healthz?deep=1"));
    const body = await res.json() as HealthResponse;
    expect(body.status).toBe("ok");
    expect(body.providerPing).toBe("ok");
    expect(ping).toHaveBeenCalledOnce();
  });

  it("returns status=degraded and providerPing=error when ping throws", async () => {
    const ping = vi.fn().mockRejectedValue(new Error("auth token invalid"));
    const handler = createHealthHandler(
      { name: "s", version: "1.0.0", toolCount: 3, pingProvider: ping },
    );
    const res = await handler(makeRequest("/healthz?deep=1"));
    // Always 200 — health check never fails with non-200
    expect(res.status).toBe(200);
    const body = await res.json() as HealthResponse;
    expect(body.status).toBe("degraded");
    expect(body.providerPing).toBe("error");
    expect(body.providerError).toBe("auth token invalid");
  });

  it("does NOT call pingProvider on shallow request (no deep=1)", async () => {
    const ping = vi.fn().mockResolvedValue(undefined);
    const handler = createHealthHandler(
      { name: "s", version: "1.0.0", toolCount: 3, pingProvider: ping },
    );
    await handler(makeRequest("/healthz"));
    expect(ping).not.toHaveBeenCalled();
  });

  it("sanitizes non-Error thrown by pingProvider", async () => {
    const ping = vi.fn().mockRejectedValue("string error");
    const handler = createHealthHandler(
      { name: "s", version: "1.0.0", toolCount: 1, pingProvider: ping },
    );
    const res = await handler(makeRequest("/healthz?deep=1"));
    const body = await res.json() as HealthResponse;
    expect(body.providerError).toBe("unknown provider error");
  });

  it("ignores deep=1 when no pingProvider is configured", async () => {
    const handler = createHealthHandler({ name: "s", version: "1.0.0", toolCount: 1 });
    const res = await handler(makeRequest("/healthz?deep=1"));
    const body = await res.json() as HealthResponse;
    // Should still be ok, no providerPing key
    expect(body.status).toBe("ok");
    expect(body.providerPing).toBeUndefined();
  });

  it("Content-Type is application/json", async () => {
    const handler = createHealthHandler({ name: "s", version: "1.0.0", toolCount: 0 });
    const res = await handler(makeRequest("/healthz"));
    expect(res.headers.get("Content-Type")).toBe("application/json");
  });
});
