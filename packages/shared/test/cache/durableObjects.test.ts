import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { CacheStore } from "../../src/cache/durableObjects.js";

describe("CacheStore", () => {
  let store: CacheStore;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-05-29T00:00:00Z"));
    store = new CacheStore();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("returns null for a cache miss", async () => {
    const result = await store.get("missing-key");
    expect(result).toBeNull();
  });

  it("returns the value for a cache hit", async () => {
    await store.set("my-key", { value: 42 }, 60);
    const result = await store.get<{ value: number }>("my-key");
    expect(result).not.toBeNull();
    expect(result?.data).toEqual({ value: 42 });
    expect(result?.stale).toBe(false);
  });

  it("marks an entry stale after TTL expires", async () => {
    await store.set("my-key", "some-data", 10); // 10-second TTL
    // Advance 11 seconds
    vi.setSystemTime(new Date(Date.now() + 11_000));
    const result = await store.get<string>("my-key");
    expect(result?.stale).toBe(true);
  });

  it("entry is not stale within TTL window", async () => {
    await store.set("my-key", "data", 60);
    vi.setSystemTime(new Date(Date.now() + 30_000)); // 30s later — still fresh
    const result = await store.get<string>("my-key");
    expect(result?.stale).toBe(false);
  });

  it("delete() removes a cached entry", async () => {
    await store.set("to-delete", "val", 60);
    await store.delete("to-delete");
    const result = await store.get("to-delete");
    expect(result).toBeNull();
  });

  it("size reflects number of stored entries", async () => {
    expect(store.size).toBe(0);
    await store.set("k1", "v1", 60);
    await store.set("k2", "v2", 60);
    expect(store.size).toBe(2);
  });

  it("setForApi stores using api:subKey composite key", async () => {
    await store.setForApi("metrics", "sys.cpu", { series: [] });
    const result = await store.getForApi<{ series: unknown[] }>("metrics", "sys.cpu");
    expect(result).not.toBeNull();
    expect(result?.data).toEqual({ series: [] });
  });

  it("getForApi returns null for missing api+subKey pair", async () => {
    const result = await store.getForApi("spans", "nonexistent");
    expect(result).toBeNull();
  });

  it("cleanup() removes entries that are 2x past TTL", async () => {
    await store.set("stale-entry", "old", 10); // 10s TTL
    // Advance 21s — now 2x past TTL (10s * 2 = 20s)
    vi.setSystemTime(new Date(Date.now() + 21_000));
    const cleaned = await store.cleanup();
    expect(cleaned).toBe(1);
    expect(store.size).toBe(0);
  });

  it("cleanup() does not remove entries within 2x TTL grace period", async () => {
    await store.set("fresh", "data", 60);
    await store.set("stale-grace", "data", 10); // stale after 10s, cleaned after 20s
    vi.setSystemTime(new Date(Date.now() + 15_000)); // 15s — stale but not 2x
    const cleaned = await store.cleanup();
    expect(cleaned).toBe(0);
  });
});
