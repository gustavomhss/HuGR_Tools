import { describe, it, expect, beforeEach } from "vitest";
import { IdResolver } from "../../src/formatter/idResolver.js";

const UUID_A = "550e8400-e29b-41d4-a716-446655440000";
const UUID_B = "6ba7b810-9dad-11d1-80b4-00c04fd430c8";

describe("IdResolver", () => {
  let resolver: IdResolver;

  beforeEach(() => {
    resolver = new IdResolver();
  });

  it("returns non-UUID strings unchanged", () => {
    expect(resolver.resolve("my-service")).toBe("my-service");
    expect(resolver.resolve("production")).toBe("production");
  });

  it("abbreviates an unregistered UUID", () => {
    const result = resolver.resolve(UUID_A);
    expect(result).toBe(UUID_A.slice(0, 8) + "...");
  });

  it("resolves a registered UUID to its name", () => {
    resolver.register(UUID_A, "payment-service");
    expect(resolver.resolve(UUID_A)).toBe("payment-service");
  });

  it("register is case-insensitive", () => {
    resolver.register(UUID_A.toUpperCase(), "web-service");
    expect(resolver.resolve(UUID_A.toLowerCase())).toBe("web-service");
  });

  it("registerBatch registers multiple entries", () => {
    resolver.registerBatch([
      { id: UUID_A, name: "svc-a" },
      { id: UUID_B, name: "svc-b" },
    ]);
    expect(resolver.resolve(UUID_A)).toBe("svc-a");
    expect(resolver.resolve(UUID_B)).toBe("svc-b");
  });

  it("resolveInText replaces UUID tokens in a larger string", () => {
    resolver.register(UUID_A, "checkout-svc");
    const text = `Service ${UUID_A} reported an error.`;
    const result = resolver.resolveInText(text);
    expect(result).toContain("checkout-svc");
    expect(result).not.toContain(UUID_A);
  });

  it("resolveInText abbreviates unregistered UUIDs in text", () => {
    const text = `Unknown service ${UUID_A}`;
    const result = resolver.resolveInText(text);
    expect(result).toContain(UUID_A.slice(0, 8) + "...");
  });

  it("size returns number of registered mappings", () => {
    expect(resolver.size).toBe(0);
    resolver.register(UUID_A, "svc-a");
    expect(resolver.size).toBe(1);
    resolver.register(UUID_B, "svc-b");
    expect(resolver.size).toBe(2);
  });

  it("clear() removes all mappings", () => {
    resolver.register(UUID_A, "svc-a");
    resolver.clear();
    expect(resolver.size).toBe(0);
    // Should abbreviate after clear
    expect(resolver.resolve(UUID_A)).toBe(UUID_A.slice(0, 8) + "...");
  });
});
