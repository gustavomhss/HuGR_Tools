import { describe, it, expect } from "vitest";
import cfWorker from "./server.js";

describe("CF Worker default export", () => {
  it("default export exposes fetch handler", () => {
    expect(cfWorker).toBeDefined();
    expect(typeof cfWorker.fetch).toBe("function");
  });
});

describe("GET /healthz — aws-security server", () => {
  it("returns 200 with expected JSON shape (shallow)", async () => {
    const req = new Request("https://localhost/healthz");
    const res = await cfWorker.fetch(req, {}, undefined);
    expect(res.status).toBe(200);
    const body = await res.json() as Record<string, unknown>;
    expect(body.status).toBe("ok");
    expect(body.server).toBe("hugr-aws-security");
    expect(typeof body.toolCount).toBe("number");
    expect(body.toolCount).toBe(19);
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
    expect(body.providerPing).toBeUndefined();
  });
});
