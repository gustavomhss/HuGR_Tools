import { describe, it, expect, vi } from "vitest";
import { apmServiceListHandler } from "../../src/tools/apmServiceList.js";
import { createMockContext } from "./testHelpers.js";

describe("apm_service_list", () => {
  it("returns CSV with services", async () => {
    const ctx = createMockContext();
    (ctx.provider.getApmServices as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { id: "web-api", attributes: { name: "web-api", type: "web", language: "go", framework: "gin" } },
        { id: "auth-svc", attributes: { name: "auth-svc", type: "web", language: "python", framework: "flask" } },
        { id: "pg-db", attributes: { name: "pg-db", type: "db", language: "unknown", framework: "unknown" } },
      ],
    });

    const result = await apmServiceListHandler({ environment: "production" }, ctx);

    expect(result.content).toContain("service,type,language,framework");
    expect(result.content).toContain("web-api");
    expect(result.content).toContain("auth-svc");
    expect(result.content).toContain("pg-db");
    expect(result.hints).toContain("3 services in production environment");
  });

  it("throws when no services found", async () => {
    const ctx = createMockContext();
    (ctx.provider.getApmServices as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    await expect(
      apmServiceListHandler({ environment: "staging" }, ctx),
    ).rejects.toThrow("No APM services found");
  });

  it("passes environment to API call", async () => {
    const ctx = createMockContext();
    (ctx.provider.getApmServices as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{ id: "svc", attributes: { name: "svc", type: "web", language: "go", framework: "gin" } }],
    });

    await apmServiceListHandler({ environment: "staging" }, ctx);

    expect(ctx.provider.getApmServices).toHaveBeenCalledWith("staging");
  });

  it("sorts services alphabetically", async () => {
    const ctx = createMockContext();
    (ctx.provider.getApmServices as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { id: "zebra", attributes: { name: "zebra", type: "web" } },
        { id: "alpha", attributes: { name: "alpha", type: "web" } },
        { id: "beta", attributes: { name: "beta", type: "db" } },
      ],
    });

    const result = await apmServiceListHandler({ environment: "production" }, ctx);

    const lines = result.content.split("\n");
    const dataLines = lines.filter((l) => !l.startsWith("#") && !l.startsWith("-") && l.includes(","));
    const serviceNames = dataLines.slice(1).map((l) => l.split(",")[0]);
    expect(serviceNames).toEqual(["alpha", "beta", "zebra"]);
  });
});
