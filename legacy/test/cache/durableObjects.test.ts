import { describe, it, expect, vi, beforeEach } from "vitest";
import { CacheStore } from "../../src/cache/durableObjects.js";

describe("CacheStore", () => {
  let cache: CacheStore;

  beforeEach(() => {
    cache = new CacheStore();
  });

  it("returns null for missing key", async () => {
    const result = await cache.get("nonexistent");
    expect(result).toBeNull();
  });

  it("stores and retrieves data", async () => {
    await cache.set("key1", { value: 42 }, 300);
    const result = await cache.get<{ value: number }>("key1");

    expect(result).not.toBeNull();
    expect(result!.data.value).toBe(42);
    expect(result!.stale).toBe(false);
    expect(result!.ttl).toBe(300);
  });

  it("marks entry as stale after TTL expires", async () => {
    const pastTime = Date.now() - 400_000; // 400 seconds ago
    await cache.set("key2", "old-data", 300);

    // Manually adjust cachedAt to simulate time passing
    const entry = await cache.get<string>("key2");
    expect(entry).not.toBeNull();

    // Use fake time approach
    vi.useFakeTimers();
    await cache.set("key3", "data", 1); // 1 second TTL
    vi.advanceTimersByTime(2000); // advance 2 seconds
    const result = await cache.get<string>("key3");
    expect(result).not.toBeNull();
    expect(result!.stale).toBe(true);
    vi.useRealTimers();
  });

  it("setForApi uses correct TTL from constants", async () => {
    await cache.setForApi("metrics", "test-query", { series: [] });
    const result = await cache.getForApi<{ series: unknown[] }>("metrics", "test-query");

    expect(result).not.toBeNull();
    expect(result!.data.series).toEqual([]);
    expect(result!.ttl).toBe(60); // metrics TTL from constants
  });

  it("getForApi returns null for missing entry", async () => {
    const result = await cache.getForApi("slo", "missing");
    expect(result).toBeNull();
  });

  it("delete removes entry", async () => {
    await cache.set("to-delete", "data", 300);
    expect(await cache.get("to-delete")).not.toBeNull();

    await cache.delete("to-delete");
    expect(await cache.get("to-delete")).toBeNull();
  });

  it("cleanup removes expired entries (2x TTL)", async () => {
    vi.useFakeTimers();
    await cache.set("fresh", "data", 300);
    await cache.set("expired", "old", 1); // 1 second TTL
    vi.advanceTimersByTime(3000); // 3 seconds — past 2x TTL of 1s

    const cleaned = await cache.cleanup();
    expect(cleaned).toBe(1);
    expect(await cache.get("fresh")).not.toBeNull();
    expect(await cache.get("expired")).toBeNull();
    vi.useRealTimers();
  });

  it("size returns correct count", async () => {
    expect(cache.size).toBe(0);
    await cache.set("a", 1, 300);
    await cache.set("b", 2, 300);
    expect(cache.size).toBe(2);
  });

  it("setForApi uses different TTLs for different APIs", async () => {
    await cache.setForApi("metrics", "q1", "data1");
    await cache.setForApi("service_catalog", "q2", "data2");

    const metrics = await cache.getForApi<string>("metrics", "q1");
    const catalog = await cache.getForApi<string>("service_catalog", "q2");

    expect(metrics!.ttl).toBe(60);    // metrics = 60s
    expect(catalog!.ttl).toBe(3600);  // service_catalog = 3600s
  });
});
