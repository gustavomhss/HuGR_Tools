// Pluggable rate-limit strategy —  (distributed rate-limit & abuse protection).
//
// PROBLEM
// The legacy limiter was a `Map` inside the `createServer` closure: correct on a
// single isolate, but CF Workers spread a deployment across many isolates, each
// with its own Map.  A caller can multiply their quota by N_isolates by spreading
// requests around (docs/architecture/RATELIMIT.md).  This module replaces it with
// a pluggable `RateLimitStore` so the *same* call-site works against:
//
//   - "memory"  : a process-local Map. Default for local/tests; identical to the
//                 legacy behaviour, so existing tests keep passing.
//   - "durable" : a Durable-Object-backed store (strict global cap). Production.
//   - "kv"      : a KV-backed store (best-effort global cap, eventually consistent,
//                 cheaper than DO). For hosts that accept weaker guarantees.
//
// All three implement the single async `consume()` contract.  The verdict carries
// `resetInSec` so the caller can surface a precise Retry-After.

import type {
  DurableObjectNamespace,
  KVNamespace,
} from "./durable/types.js";
import type { ConsumeResponse } from "./durable/RateLimiter.js";

/** Verdict returned by every backend for a single `consume`. */
export interface RateLimitVerdict {
  /** True when the request is within quota and should proceed. */
  allowed: boolean;
  /** Current count in the active window (post-increment when allowed). */
  count: number;
  /** The cap that was applied. */
  limit: number;
  /** Seconds until the window resets — surface as Retry-After when !allowed. */
  resetInSec: number;
}

/**
 * Backend contract.  `consume` MUST be atomic per `key`: increment-and-check in
 * one step.  The DO and memory backends are strictly atomic; the KV backend is
 * best-effort (documented below).
 */
export interface RateLimitStore {
  /** The strategy name — surfaced in logs/metrics so ops can see which backend is live. */
  readonly kind: "memory" | "durable" | "kv";
  consume(key: string, windowMs: number, maxRequests: number): Promise<RateLimitVerdict>;
}

// ─────────────────────────────────────────────────────────────────────────────
// In-memory backend (default; local + tests)
// ─────────────────────────────────────────────────────────────────────────────

interface MemoryEntry {
  count: number;
  windowStart: number;
}

/**
 * Process-local sliding-window store.  Mirrors the legacy `checkRateLimit`
 * exactly (including the lazy bounded eviction) so existing kernel tests observe
 * identical behaviour.  A single instance can be *shared* between two
 * `createServer` calls to simulate a single global store across isolates — see
 * the distributed-property test.
 */
export class MemoryRateLimitStore implements RateLimitStore {
  readonly kind = "memory" as const;
  private readonly store = new Map<string, MemoryEntry>();

  async consume(key: string, windowMs: number, maxRequests: number): Promise<RateLimitVerdict> {
    const now = Date.now();
    let entry = this.store.get(key);

    if (!entry || now - entry.windowStart >= windowMs) {
      // Lazily evict expired entries (cap at 50 per call to avoid CPU spikes) —
      // same bound as the legacy limiter.
      let evicted = 0;
      for (const [k, e] of this.store) {
        if (evicted >= 50) break;
        if (now - e.windowStart >= windowMs) {
          this.store.delete(k);
          evicted++;
        }
      }
      entry = { count: 0, windowStart: now };
      this.store.set(key, entry);
    }

    if (entry.count >= maxRequests) {
      const resetInMs = entry.windowStart + windowMs - now;
      return {
        allowed: false,
        count: entry.count,
        limit: maxRequests,
        resetInSec: Math.max(0, Math.ceil(resetInMs / 1000)),
      };
    }

    entry.count++;
    return { allowed: true, count: entry.count, limit: maxRequests, resetInSec: 0 };
  }

  /** Test-only — clear all window state. */
  reset(): void {
    this.store.clear();
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Durable-Object backend (production; strict global cap)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Routes each key to a per-key Durable Object instance and asks it to consume a
 * slot.  Because a DO id maps to exactly one object globally, the cap is strict
 * regardless of how many isolates are in play.
 *
 * Sharding: one DO per user-key keeps each object's load tiny and avoids a hot
 * single object.  `idFromName(key)` is deterministic, so all isolates converge on
 * the same instance for the same key.
 */
export class DurableObjectRateLimitStore implements RateLimitStore {
  readonly kind = "durable" as const;

  constructor(private readonly namespace: DurableObjectNamespace) {}

  async consume(key: string, windowMs: number, maxRequests: number): Promise<RateLimitVerdict> {
    const id = this.namespace.idFromName(key);
    const stub = this.namespace.get(id);
    const res = await stub.fetch("https://rate-limiter/consume", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key, windowMs, maxRequests }),
    });
    if (!res.ok) {
      // Fail-OPEN on DO error: a limiter outage must not take the whole service
      // down.  The error is the caller's to log; here we allow the request so a
      // transient DO blip degrades to "no limit" rather than "all 5xx".
      return { allowed: true, count: 0, limit: maxRequests, resetInSec: 0 };
    }
    const verdict = (await res.json()) as ConsumeResponse;
    return verdict;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// KV backend (best-effort global cap; eventually consistent)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * KV-backed store.  CONSISTENCY CAVEAT: KV is eventually consistent and has no
 * atomic read-modify-write, so two concurrent isolates can both read the same
 * count and both write count+1 — the cap is therefore *soft* (a small overshoot
 * is possible under high concurrency).  Use only when an approximate global cap
 * is acceptable and DO cost/complexity is not warranted; prefer "durable" for a
 * strict guarantee.
 */
export class KVRateLimitStore implements RateLimitStore {
  readonly kind = "kv" as const;

  constructor(private readonly kv: KVNamespace) {}

  async consume(key: string, windowMs: number, maxRequests: number): Promise<RateLimitVerdict> {
    const now = Date.now();
    const storageKey = `rl:${key}`;
    const raw = (await this.kv.get(storageKey, "json")) as MemoryEntry | null;

    let entry: MemoryEntry;
    if (!raw || now - raw.windowStart >= windowMs) {
      entry = { count: 0, windowStart: now };
    } else {
      entry = raw;
    }

    if (entry.count >= maxRequests) {
      const resetInMs = entry.windowStart + windowMs - now;
      return {
        allowed: false,
        count: entry.count,
        limit: maxRequests,
        resetInSec: Math.max(0, Math.ceil(resetInMs / 1000)),
      };
    }

    entry.count++;
    // TTL the key so stale windows self-clean; round up to whole seconds (min 1).
    const expirationTtl = Math.max(1, Math.ceil(windowMs / 1000));
    await this.kv.put(storageKey, JSON.stringify(entry), { expirationTtl });
    return { allowed: true, count: entry.count, limit: maxRequests, resetInSec: 0 };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Factory — resolve a store from config + the request `env`
// ─────────────────────────────────────────────────────────────────────────────

/** Rate-limit strategy selector, supplied via `ServerConfig.rateLimitStrategy`. */
export type RateLimitStrategy =
  /** Process-local Map. Default. Single-isolate / tests / local. */
  | { kind: "memory" }
  /**
   * Durable-Object-backed strict global cap.  `binding` is the name of the
   * `[[durable_objects.bindings]]` entry in wrangler.toml (resolved off `env` per
   * request).  Falls back to memory if the binding is absent (e.g. local dev).
   */
  | { kind: "durable"; binding: string }
  /**
   * KV-backed best-effort global cap.  `binding` names a `[[kv_namespaces]]`
   * entry.  Falls back to memory if absent.
   */
  | { kind: "kv"; binding: string }
  /** Inject a fully-constructed store (tests; or a host-custom backend). */
  | { kind: "custom"; store: RateLimitStore };

/**
 * Resolve the active `RateLimitStore` for a request.
 *
 * The memory store passed as `fallback` is created once per `createServer` so the
 * legacy per-instance semantics are preserved when no distributed binding is
 * present (local dev, tests, or a misconfigured deploy — fail-safe to local
 * limiting rather than no limiting).
 *
 * @param strategy  the configured strategy (defaults to memory upstream)
 * @param env       the per-request Worker env (carries DO/KV bindings)
 * @param fallback  the per-instance memory store to use when a binding is missing
 */
export function resolveRateLimitStore(
  strategy: RateLimitStrategy,
  env: Record<string, unknown>,
  fallback: MemoryRateLimitStore,
): RateLimitStore {
  switch (strategy.kind) {
    case "memory":
      return fallback;
    case "custom":
      return strategy.store;
    case "durable": {
      const ns = env[strategy.binding] as DurableObjectNamespace | undefined;
      if (ns && typeof ns.idFromName === "function" && typeof ns.get === "function") {
        return new DurableObjectRateLimitStore(ns);
      }
      // Binding missing — degrade to per-instance memory limiting, never to none.
      return fallback;
    }
    case "kv": {
      const kv = env[strategy.binding] as KVNamespace | undefined;
      if (kv && typeof kv.get === "function" && typeof kv.put === "function") {
        return new KVRateLimitStore(kv);
      }
      return fallback;
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Pre-auth gate — coarse abuse protection BEFORE identity.authenticate
// ─────────────────────────────────────────────────────────────────────────────

/** Configuration for the pre-auth limiter gate. */
export interface PreAuthGateConfig {
  /** Window length in ms. */
  windowMs: number;
  /** Max requests per source per window (coarse, generous — anti-flood, not per-user). */
  maxRequests: number;
}

/**
 * Default pre-auth gate: 300 requests / 60 s per source.  Deliberately looser
 * than the per-user cap — its job is to blunt unauthenticated floods (auth itself
 * costs CPU / an introspect round-trip) before the expensive auth step, not to
 * meter legitimate per-user traffic.
 */
export const DEFAULT_PRE_AUTH_GATE: PreAuthGateConfig = {
  windowMs: 60_000,
  maxRequests: 300,
};

/**
 * Derive a coarse source key for the pre-auth gate from request headers.
 *
 * Order of preference: CF's `CF-Connecting-IP` (trustworthy on Workers) →
 * the first hop of `X-Forwarded-For` → a constant bucket.  We never trust a
 * client-set identity here (there is none yet — auth hasn't run).  When no IP is
 * available the gate degrades to a single shared bucket: still a global flood
 * ceiling, just not per-source.
 */
export function preAuthSourceKey(request: Request): string {
  const cfIp = request.headers.get("CF-Connecting-IP");
  if (cfIp) return `preauth:${cfIp}`;
  const xff = request.headers.get("X-Forwarded-For");
  if (xff) {
    const first = xff.split(",")[0]?.trim();
    if (first) return `preauth:${first}`;
  }
  return "preauth:unknown";
}
