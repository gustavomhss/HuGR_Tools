// RateLimiter Durable Object class direct tests.
// Exercises the DO's `consume()` window arithmetic and its `fetch` HTTP protocol
// against a MemoryDurableStorage (the storage contract a real DO satisfies).

import { describe, it, expect, vi } from "vitest";
import { RateLimiter, type ConsumeResponse } from "../../src/mcp/durable/RateLimiter.js";
import { MemoryDurableStorage } from "../../src/mcp/durable/memory-storage.js";

function makeLimiter(): RateLimiter {
  return new RateLimiter({ storage: new MemoryDurableStorage() });
}

async function consumeViaFetch(
  limiter: RateLimiter,
  body: { key: string; windowMs: number; maxRequests: number },
): Promise<{ status: number; json: ConsumeResponse }> {
  const res = await limiter.fetch("https://rate-limiter/consume", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json()) as ConsumeResponse };
}

describe("RateLimiter DO — consume()", () => {
  it("counts up to maxRequests then denies", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const lim = makeLimiter();

    expect((await lim.consume("k", 60_000, 2)).allowed).toBe(true);
    expect((await lim.consume("k", 60_000, 2)).allowed).toBe(true);
    const denied = await lim.consume("k", 60_000, 2);
    expect(denied.allowed).toBe(false);
    expect(denied.count).toBe(2);
    expect(denied.resetInSec).toBeGreaterThan(0);

    vi.useRealTimers();
  });

  it("starts a fresh window after windowMs", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const lim = makeLimiter();
    await lim.consume("k", 1_000, 1);
    expect((await lim.consume("k", 1_000, 1)).allowed).toBe(false);
    vi.advanceTimersByTime(1_001);
    expect((await lim.consume("k", 1_000, 1)).allowed).toBe(true);
    vi.useRealTimers();
  });

  it("keeps distinct keys independent", async () => {
    const lim = makeLimiter();
    expect((await lim.consume("a", 60_000, 1)).allowed).toBe(true);
    expect((await lim.consume("b", 60_000, 1)).allowed).toBe(true);
    expect((await lim.consume("a", 60_000, 1)).allowed).toBe(false);
  });
});

describe("RateLimiter DO — fetch protocol", () => {
  it("POST /consume returns a 200 verdict", async () => {
    const lim = makeLimiter();
    const { status, json } = await consumeViaFetch(lim, { key: "k", windowMs: 60_000, maxRequests: 1 });
    expect(status).toBe(200);
    expect(json.allowed).toBe(true);
    expect(json.limit).toBe(1);
  });

  it("rejects non-POST or wrong path with 404", async () => {
    const lim = makeLimiter();
    const res = await lim.fetch("https://rate-limiter/other", { method: "POST" });
    expect(res.status).toBe(404);

    const res2 = await lim.fetch("https://rate-limiter/consume", { method: "GET" });
    expect(res2.status).toBe(404);
  });

  it("rejects a malformed body with 400", async () => {
    const lim = makeLimiter();
    const res = await lim.fetch("https://rate-limiter/consume", {
      method: "POST",
      body: "not json",
    });
    expect(res.status).toBe(400);
  });

  it("rejects a body missing required fields with 400", async () => {
    const lim = makeLimiter();
    const res = await lim.fetch("https://rate-limiter/consume", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key: "k" }),
    });
    expect(res.status).toBe(400);
  });

  it("the second POST over the cap returns allowed=false", async () => {
    const lim = makeLimiter();
    await consumeViaFetch(lim, { key: "k", windowMs: 60_000, maxRequests: 1 });
    const { json } = await consumeViaFetch(lim, { key: "k", windowMs: 60_000, maxRequests: 1 });
    expect(json.allowed).toBe(false);
  });
});
