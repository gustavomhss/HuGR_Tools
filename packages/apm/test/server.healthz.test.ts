import { describe, it, expect } from "vitest";
import cfWorker from "../src/server.js";

describe("GET /healthz — apm server", () => {
  it("returns 200 with expected JSON shape (shallow)", async () => {
    const req = new Request("https://localhost/healthz");
    const res = await cfWorker.fetch(req, {}, undefined);
    expect(res.status).toBe(200);
    const body = await res.json() as Record<string, unknown>;
    expect(body.status).toBe("ok");
    expect(body.server).toBe("hugr-datadog-apm");
    expect(body.version).toBe("1.0.0");
    expect(typeof body.toolCount).toBe("number");
    expect(body.toolCount).toBe(17);
    expect(typeof body.uptime_s).toBe("number");
  });

  it("returns 200 for /health alias", async () => {
    const req = new Request("https://localhost/health");
    const res = await cfWorker.fetch(req, {}, undefined);
    expect(res.status).toBe(200);
    const body = await res.json() as Record<string, unknown>;
    expect(body.status).toBe("ok");
  });

  it("returns 200 for deep=1 with no providerPing (no pingProvider configured)", async () => {
    const req = new Request("https://localhost/healthz?deep=1");
    const res = await cfWorker.fetch(req, {}, undefined);
    expect(res.status).toBe(200);
    const body = await res.json() as Record<string, unknown>;
    expect(body.status).toBe("ok");
    // No pingProvider registered, so providerPing is absent
    expect(body.providerPing).toBeUndefined();
  });

  it("Content-Type is application/json", async () => {
    const req = new Request("https://localhost/healthz");
    const res = await cfWorker.fetch(req, {}, undefined);
    expect(res.headers.get("content-type")).toBe("application/json");
  });
});
