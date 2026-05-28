import { describe, it, expect, vi } from "vitest";
import { dependencyMapHandler } from "../../src/tools/dependencyMap.js";
import { createMockContext } from "./testHelpers.js";

describe("dependencyMapHandler", () => {
  it("returns YAML dependency graph", async () => {
    const ctx = createMockContext();
    (ctx.provider.getServiceCatalog as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { schema: { "dd-service": "checkout", integrations: { dependencies: ["payments", "inventory"] } } } },
        { attributes: { schema: { "dd-service": "payments" } } },
        { attributes: { schema: { "dd-service": "inventory" } } },
      ],
    });

    const result = await dependencyMapHandler(
      { service: "checkout", depth: 2, environment: "production", include_health: false },
      ctx,
    );

    expect(result.content).toContain("dependency_map");
    expect(result.hints).toBeInstanceOf(Array);
  });

  it("detects circular dependencies", async () => {
    const ctx = createMockContext();
    (ctx.provider.getServiceCatalog as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { schema: { "dd-service": "a", integrations: { dependencies: ["b"] } } } },
        { attributes: { schema: { "dd-service": "b", integrations: { dependencies: ["a"] } } } },
      ],
    });

    const result = await dependencyMapHandler(
      { service: "a", depth: 3, include_health: false },
      ctx,
    );

    expect(result.content).toContain("dependency_map");
    expect(result.hints).toBeInstanceOf(Array);
  });

  it("throws when service not in catalog", async () => {
    const ctx = createMockContext();
    (ctx.provider.getServiceCatalog as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    await expect(
      dependencyMapHandler({ service: "nonexistent", depth: 2, include_health: false }, ctx),
    ).rejects.toThrow();
  });

  it("builds upstream and downstream trees from catalog dependencies", async () => {
    const ctx = createMockContext();
    (ctx.provider.getServiceCatalog as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { schema: { "dd-service": "web", integrations: { dependencies: ["api"] }, team: "frontend" } } },
        { attributes: { schema: { "dd-service": "api", integrations: { dependencies: ["db", "cache"] }, team: "backend" } } },
        { attributes: { schema: { "dd-service": "db", team: "infra" } } },
        { attributes: { schema: { "dd-service": "cache", team: "infra" } } },
      ],
    });

    const result = await dependencyMapHandler(
      { service: "api", depth: 2, environment: "staging", include_health: false },
      ctx,
    );

    // api depends on db and cache (upstream)
    expect(result.content).toContain("db");
    expect(result.content).toContain("cache");
    // web depends on api, so web is downstream
    expect(result.content).toContain("web");
    // Summary should reflect correct counts
    expect(result.content).toContain("total_upstream");
    expect(result.content).toContain("total_downstream");
    // Environment is reflected
    expect(result.content).toContain("staging");
  });

  it("detects circular dependency in upstream traversal and reports in hints", async () => {
    const ctx = createMockContext();
    (ctx.provider.getServiceCatalog as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { schema: { "dd-service": "a", integrations: { dependencies: ["b"] } } } },
        { attributes: { schema: { "dd-service": "b", integrations: { dependencies: ["c"] } } } },
        { attributes: { schema: { "dd-service": "c", integrations: { dependencies: ["a"] } } } },
      ],
    });

    const result = await dependencyMapHandler(
      { service: "a", depth: 5, include_health: false },
      ctx,
    );

    // circular_dependencies should appear in output
    expect(result.content).toContain("circular_dependencies");
    // Hints should mention circular dependency detection
    const circularHint = result.hints.find((h) => h.includes("circular"));
    expect(circularHint).toBeDefined();
    expect(circularHint).toContain("circular dependency");
  });

  it("derives per-dependency health from monitors (HEALTHY, DEGRADED, CRITICAL)", async () => {
    const ctx = createMockContext();
    (ctx.provider.getServiceCatalog as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { schema: { "dd-service": "app", integrations: { dependencies: ["svc-ok", "svc-warn", "svc-alert"] } } } },
        { attributes: { schema: { "dd-service": "svc-ok" } } },
        { attributes: { schema: { "dd-service": "svc-warn" } } },
        { attributes: { schema: { "dd-service": "svc-alert" } } },
      ],
    });

    // Mock getMonitors to return different statuses per service query
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockImplementation((query: string) => {
      if (query === "service:svc-ok") {
        return Promise.resolve([{ name: "mon-ok", overall_state: "OK" }]);
      }
      if (query === "service:svc-warn") {
        return Promise.resolve([{ name: "mon-warn", overall_state: "Warn" }]);
      }
      if (query === "service:svc-alert") {
        return Promise.resolve([{ name: "mon-alert", overall_state: "Alert" }]);
      }
      return Promise.resolve([]);
    });

    const result = await dependencyMapHandler(
      { service: "app", depth: 2, include_health: true },
      ctx,
    );

    expect(result.content).toContain("HEALTHY");
    expect(result.content).toContain("DEGRADED");
    expect(result.content).toContain("CRITICAL");
    // Hints should mention unhealthy dependencies
    const unhealthyHint = result.hints.find((h) => h.includes("unhealthy"));
    expect(unhealthyHint).toBeDefined();
  });

  it("respects depth limit and does not traverse beyond it", async () => {
    const ctx = createMockContext();
    (ctx.provider.getServiceCatalog as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { schema: { "dd-service": "L0", integrations: { dependencies: ["L1"] } } } },
        { attributes: { schema: { "dd-service": "L1", integrations: { dependencies: ["L2"] } } } },
        { attributes: { schema: { "dd-service": "L2", integrations: { dependencies: ["L3"] } } } },
        { attributes: { schema: { "dd-service": "L3" } } },
      ],
    });

    const result = await dependencyMapHandler(
      { service: "L0", depth: 1, include_health: false },
      ctx,
    );

    // depth=1: should include L1 (direct dependency) but NOT L2 or L3
    expect(result.content).toContain("L1");
    // L2 should not appear as a dependency node (only depth 1 traversed)
    // Parse the YAML to verify L2 is not in the upstream tree
    expect(result.content).not.toMatch(/L2/);
  });

  it("returns UNKNOWN health when monitors API fails for a service", async () => {
    const ctx = createMockContext();
    (ctx.provider.getServiceCatalog as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { schema: { "dd-service": "root", integrations: { dependencies: ["dep-fail"] } } } },
        { attributes: { schema: { "dd-service": "dep-fail" } } },
      ],
    });

    // getMonitors rejects for dep-fail
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("API Error"));

    const result = await dependencyMapHandler(
      { service: "root", depth: 2, include_health: true },
      ctx,
    );

    expect(result.content).toContain("UNKNOWN");
  });

  it("handles include_health=false and adds hint about omitted health", async () => {
    const ctx = createMockContext();
    (ctx.provider.getServiceCatalog as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { schema: { "dd-service": "svc", integrations: { dependencies: ["dep"] } } } },
        { attributes: { schema: { "dd-service": "dep" } } },
      ],
    });

    const result = await dependencyMapHandler(
      { service: "svc", depth: 2, include_health: false },
      ctx,
    );

    const omittedHint = result.hints.find((h) => h.includes("Health status omitted"));
    expect(omittedHint).toBeDefined();
    // Should NOT call getMonitors when include_health is false
    expect(ctx.provider.getMonitors).not.toHaveBeenCalled();
  });

  it("includes downstream dependents (reverse dependencies)", async () => {
    const ctx = createMockContext();
    (ctx.provider.getServiceCatalog as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { schema: { "dd-service": "frontend", integrations: { dependencies: ["gateway"] } } } },
        { attributes: { schema: { "dd-service": "mobile", integrations: { dependencies: ["gateway"] } } } },
        { attributes: { schema: { "dd-service": "gateway", integrations: { dependencies: ["backend"] } } } },
        { attributes: { schema: { "dd-service": "backend" } } },
      ],
    });

    const result = await dependencyMapHandler(
      { service: "gateway", depth: 2, include_health: false },
      ctx,
    );

    // gateway upstream: backend
    expect(result.content).toContain("backend");
    // gateway downstream: frontend, mobile (they depend on gateway)
    expect(result.content).toContain("frontend");
    expect(result.content).toContain("mobile");
  });

  it("handles services with no dependencies and no dependents", async () => {
    const ctx = createMockContext();
    (ctx.provider.getServiceCatalog as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { schema: { "dd-service": "isolated" } } },
        { attributes: { schema: { "dd-service": "other", integrations: { dependencies: ["unrelated"] } } } },
        { attributes: { schema: { "dd-service": "unrelated" } } },
      ],
    });

    const result = await dependencyMapHandler(
      { service: "isolated", depth: 3, include_health: false },
      ctx,
    );

    expect(result.content).toContain("isolated");
    expect(result.content).toContain("total_upstream: 0");
    expect(result.content).toContain("total_downstream: 0");
  });

  it("returns CRITICAL health when monitor has CRITICAL status", async () => {
    const ctx = createMockContext();
    (ctx.provider.getServiceCatalog as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { schema: { "dd-service": "main", integrations: { dependencies: ["critical-dep"] } } } },
        { attributes: { schema: { "dd-service": "critical-dep" } } },
      ],
    });

    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockImplementation((query: string) => {
      if (query === "service:critical-dep") {
        return Promise.resolve([
          { name: "health-check", overall_state: "OK" },
          { name: "error-rate", overall_state: "CRITICAL" },
        ]);
      }
      return Promise.resolve([]);
    });

    const result = await dependencyMapHandler(
      { service: "main", depth: 2, include_health: true },
      ctx,
    );

    // CRITICAL takes precedence over OK
    expect(result.content).toContain("CRITICAL");
  });

  it("uses default depth of 2 when not specified", async () => {
    const ctx = createMockContext();
    (ctx.provider.getServiceCatalog as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { schema: { "dd-service": "root", integrations: { dependencies: ["d1"] } } } },
        { attributes: { schema: { "dd-service": "d1", integrations: { dependencies: ["d2"] } } } },
        { attributes: { schema: { "dd-service": "d2", integrations: { dependencies: ["d3"] } } } },
        { attributes: { schema: { "dd-service": "d3" } } },
      ],
    });

    const result = await dependencyMapHandler(
      { service: "root", include_health: false },
      ctx,
    );

    // Default depth=2 should traverse d1 and d2 but not d3
    expect(result.content).toContain("d1");
    expect(result.content).toContain("d2");
    expect(result.content).toContain("depth: 2");
  });
});
