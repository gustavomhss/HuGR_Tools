// rate-limit strategy unit tests.
// Covers the three backends (memory, durable-client, kv), the factory resolution
// from `env`, fail-safe fallback when a binding is missing, and pre-auth key
// derivation.

import { describe, it, expect, vi } from "vitest";
import {
  MemoryRateLimitStore,
  KVRateLimitStore,
  DurableObjectRateLimitStore,
  resolveRateLimitStore,
  preAuthSourceKey,
  DEFAULT_PRE_AUTH_GATE,
  type RateLimitStore,
  type RateLimitStrategy,
} from "../../src/mcp/rate-limit.js";
import { RateLimiter } from "../../src/mcp/durable/RateLimiter.js";
import { MemoryDurableStorage } from "../../src/mcp/durable/memory-storage.js";
import type {
  DurableObjectNamespace,
  KVNamespace,
} from "../../src/mcp/durable/types.js";

// ── MemoryRateLimitStore ───────────────────────────────────────────────────────

describe("MemoryRateLimitStore", () => {
  it("allows up to maxRequests then rejects with resetInSec", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const store = new MemoryRateLimitStore();
    const KEY = "rl:u1";

    for (let i = 0; i < 3; i++) {
      const v = await store.consume(KEY, 60_000, 3);
      expect(v.allowed).toBe(true);
      expect(v.count).toBe(i + 1);
    }

    const blocked = await store.consume(KEY, 60_000, 3);
    expect(blocked.allowed).toBe(false);
    expect(blocked.count).toBe(3);
    expect(blocked.limit).toBe(3);
    expect(blocked.resetInSec).toBeGreaterThan(0);

    vi.useRealTimers();
  });

  it("resets the window after windowMs elapses", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const store = new MemoryRateLimitStore();
    const KEY = "rl:u2";

    await store.consume(KEY, 1_000, 1);
    expect((await store.consume(KEY, 1_000, 1)).allowed).toBe(false);

    vi.advanceTimersByTime(1_001);
    expect((await store.consume(KEY, 1_000, 1)).allowed).toBe(true);

    vi.useRealTimers();
  });

  it("isolates distinct keys", async () => {
    const store = new MemoryRateLimitStore();
    expect((await store.consume("rl:a", 60_000, 1)).allowed).toBe(true);
    expect((await store.consume("rl:b", 60_000, 1)).allowed).toBe(true);
    expect((await store.consume("rl:a", 60_000, 1)).allowed).toBe(false);
  });

  it("reset() clears all windows", async () => {
    const store = new MemoryRateLimitStore();
    await store.consume("rl:c", 60_000, 1);
    store.reset();
    expect((await store.consume("rl:c", 60_000, 1)).allowed).toBe(true);
  });
});

// ── KVRateLimitStore ───────────────────────────────────────────────────────────

/** Minimal in-process KV mock matching the KVNamespace contract. */
function makeMockKV(): KVNamespace & { _store: Map<string, string> } {
  const _store = new Map<string, string>();
  return {
    _store,
    async get(key: string, _type: "json") {
      const raw = _store.get(key);
      return raw ? JSON.parse(raw) : null;
    },
    async put(key: string, value: string) {
      _store.set(key, value);
    },
  };
}

describe("KVRateLimitStore", () => {
  it("enforces the cap across sequential calls", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const kv = makeMockKV();
    const store = new KVRateLimitStore(kv);

    expect((await store.consume("u1", 60_000, 2)).allowed).toBe(true);
    expect((await store.consume("u1", 60_000, 2)).allowed).toBe(true);
    const blocked = await store.consume("u1", 60_000, 2);
    expect(blocked.allowed).toBe(false);
    expect(blocked.resetInSec).toBeGreaterThan(0);

    vi.useRealTimers();
  });

  it("reports kind = kv", () => {
    expect(new KVRateLimitStore(makeMockKV()).kind).toBe("kv");
  });
});

// ── DurableObjectRateLimitStore (client) ───────────────────────────────────────

/**
 * Build a DO namespace mock where every id routes to ONE shared RateLimiter
 * instance backed by a single MemoryDurableStorage — i.e. a single global object.
 */
function makeSharedDONamespace(): {
  namespace: DurableObjectNamespace;
  storage: MemoryDurableStorage;
} {
  const storage = new MemoryDurableStorage();
  const limiter = new RateLimiter({ storage });
  const namespace: DurableObjectNamespace = {
    idFromName: (name: string) => ({ toString: () => name }),
    get: () => ({ fetch: (input, init) => limiter.fetch(input, init) }),
  };
  return { namespace, storage };
}

describe("DurableObjectRateLimitStore", () => {
  it("routes consume through the DO and enforces the cap", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { namespace } = makeSharedDONamespace();
    const store = new DurableObjectRateLimitStore(namespace);

    expect((await store.consume("rl:u1", 60_000, 2)).allowed).toBe(true);
    expect((await store.consume("rl:u1", 60_000, 2)).allowed).toBe(true);
    expect((await store.consume("rl:u1", 60_000, 2)).allowed).toBe(false);

    vi.useRealTimers();
  });

  it("fails OPEN when the DO returns an error (limiter outage must not 5xx everything)", async () => {
    const namespace: DurableObjectNamespace = {
      idFromName: (name) => ({ toString: () => name }),
      get: () => ({
        fetch: async () => new Response("boom", { status: 500 }),
      }),
    };
    const store = new DurableObjectRateLimitStore(namespace);
    const v = await store.consume("rl:u1", 60_000, 1);
    expect(v.allowed).toBe(true);
  });
});

// ── resolveRateLimitStore (factory) ────────────────────────────────────────────

describe("resolveRateLimitStore", () => {
  const fallback = new MemoryRateLimitStore();

  it("memory strategy returns the fallback memory store", () => {
    const s = resolveRateLimitStore({ kind: "memory" }, {}, fallback);
    expect(s).toBe(fallback);
    expect(s.kind).toBe("memory");
  });

  it("custom strategy returns the injected store", () => {
    const custom: RateLimitStore = {
      kind: "memory",
      consume: async () => ({ allowed: true, count: 1, limit: 1, resetInSec: 0 }),
    };
    const s = resolveRateLimitStore({ kind: "custom", store: custom }, {}, fallback);
    expect(s).toBe(custom);
  });

  it("durable strategy resolves a DO store when the binding is present", () => {
    const { namespace } = makeSharedDONamespace();
    const env = { RATE_LIMITER: namespace };
    const strategy: RateLimitStrategy = { kind: "durable", binding: "RATE_LIMITER" };
    const s = resolveRateLimitStore(strategy, env, fallback);
    expect(s.kind).toBe("durable");
  });

  it("durable strategy falls back to memory when the binding is ABSENT (fail-safe, not fail-open)", () => {
    const strategy: RateLimitStrategy = { kind: "durable", binding: "RATE_LIMITER" };
    const s = resolveRateLimitStore(strategy, {}, fallback);
    expect(s).toBe(fallback);
  });

  it("kv strategy resolves a KV store when the binding is present", () => {
    const env = { RL_KV: makeMockKV() };
    const s = resolveRateLimitStore({ kind: "kv", binding: "RL_KV" }, env, fallback);
    expect(s.kind).toBe("kv");
  });

  it("kv strategy falls back to memory when the binding is absent", () => {
    const s = resolveRateLimitStore({ kind: "kv", binding: "RL_KV" }, {}, fallback);
    expect(s).toBe(fallback);
  });
});

// ── preAuthSourceKey ───────────────────────────────────────────────────────────

describe("preAuthSourceKey", () => {
  it("prefers CF-Connecting-IP", () => {
    const req = new Request("https://x", { headers: { "CF-Connecting-IP": "1.2.3.4" } });
    expect(preAuthSourceKey(req)).toBe("preauth:1.2.3.4");
  });

  it("falls back to the first X-Forwarded-For hop", () => {
    const req = new Request("https://x", { headers: { "X-Forwarded-For": "9.9.9.9, 10.0.0.1" } });
    expect(preAuthSourceKey(req)).toBe("preauth:9.9.9.9");
  });

  it("degrades to a single shared bucket when no IP header is present", () => {
    const req = new Request("https://x");
    expect(preAuthSourceKey(req)).toBe("preauth:unknown");
  });

  it("DEFAULT_PRE_AUTH_GATE is looser than a typical per-user cap", () => {
    expect(DEFAULT_PRE_AUTH_GATE.maxRequests).toBeGreaterThan(100);
  });
});
