# Rate-limit & abuse protection

> See also: [KERNEL_SPEC](./KERNEL_SPEC.md), [HANDOFF_CHECKLIST](../handoff/HANDOFF_CHECKLIST.md)
>
> ** (Distributed rate-limit & abuse protection)** replaced the per-isolate
> in-memory limiter with a pluggable strategy whose production backend is a
> **Durable Object** — a strict, global, per-user cap that holds across CF's
> distributed isolates. The legacy in-memory path is preserved (and is the
> default) for local/single-isolate/test use.

## The problem  solves

CF Workers run a deployment across **many isolates**, each with its own
module/closure state. The previous limiter was a `Map` inside the `createServer`
closure: correct on one isolate, but **per-isolate**, so a caller could multiply
their effective quota by spreading requests across isolates. The cap-per-user
across a deployment was therefore `N_isolates × maxRequests`, not `maxRequests`.

A **Durable Object** is the inverse of an isolate: for a given DO id there is
exactly **one** instance globally, and every isolate that derives the same id
routes to it. Sharding the id by user (`rl:<userId>`) yields a strict per-user
cap while keeping each object's load tiny.

## Architecture

```
                       ┌────────────────────────── createServer (isolate A) ─┐
  request ──► pre-auth gate ──► authenticate ──► per-user rate limit ──► tool │
                       └──────────────────────────────────┬──────────────────┘
                       ┌──────────────── isolate B ────────┼─────────────────┐
  request ──► pre-auth gate ──► authenticate ──► per-user rate limit ──► tool │
                       └──────────────────────────────────┬──────────────────┘
                                                           ▼
                                       resolveRateLimitStore(strategy, env)
                                                           │
                          ┌───────────────┬────────────────┴───────────┐
                          ▼               ▼                            ▼
                  MemoryRateLimitStore  KVRateLimitStore   DurableObjectRateLimitStore
                  (process-local Map)   (best-effort,      (strict global cap)
                   default / tests       eventually          │ stub.fetch POST /consume
                   / local)              consistent)         ▼
                                                      RateLimiter (DO class)
                                                      one instance per key, globally
```

Files (all in `packages/kernel/src/mcp/`):

| File | Role |
|------|------|
| `rate-limit.ts` | `RateLimitStore` contract; `Memory` / `KV` / `DurableObject` backends; `resolveRateLimitStore` factory; pre-auth gate helpers. |
| `durable/RateLimiter.ts` | The **Durable Object class** (`POST /consume` → window arithmetic against `state.storage`). |
| `durable/types.ts` | Minimal CF binding contracts (`DurableObjectNamespace`, `KVNamespace`, …) so the kernel compiles on Node and Workers. |
| `durable/memory-storage.ts` | `MemoryDurableStorage` — Map-backed `DurableStorage` for tests/local. |
| `server.ts` | The single call-site: resolves a store per request from `env`, applies the pre-auth gate, then the per-user limit. |

## Strategies

Configured via `ServerConfig.rateLimitStrategy` (default `{ kind: "memory" }`):

| Strategy | Guarantee | Use |
|----------|-----------|-----|
| `{ kind: "memory" }` | Per-isolate cap. Identical to legacy behaviour. | Local, tests, single-isolate. **Default.** |
| `{ kind: "durable", binding }` | **Strict global** per-user cap across all isolates. | **Production.** |
| `{ kind: "kv", binding }` | Best-effort global cap. KV is eventually consistent with no atomic RMW, so the cap is *soft* (small overshoot possible under concurrency). | Hosts that accept an approximate cap and want to avoid DO cost. |
| `{ kind: "custom", store }` | Whatever the injected store does. | Tests, host-custom backends. |

**Fail-safe fallback:** if a `durable`/`kv` binding is **absent** from the request
`env` (e.g. local dev, or a misconfigured deploy), the limiter degrades to the
per-instance memory store — never to *no* limiting.

**Fail-open on DO error:** if the DO `fetch` returns an error status, the
`DurableObjectRateLimitStore` allows the request (returns `allowed: true`). A
limiter outage must degrade to "no limit", not "all 5xx".

## Pre-auth gate

`ServerConfig.preAuthGate` (default: disabled) applies a coarse **per-source**
limit *before* `identity.authenticate` runs, so an unauthenticated flood is
blunted before the CPU / introspect cost of auth. Source key precedence:
`CF-Connecting-IP` → first `X-Forwarded-For` hop → a single shared bucket.

- `preAuthGate: true` → `DEFAULT_PRE_AUTH_GATE` (300 req / 60 s per source).
- `preAuthGate: { windowMs, maxRequests }` → tuned.

It uses the same resolved backend as the per-user limit, so in production the
pre-auth ceiling is also global.

## `tools/list` exemption

`tools/list` is rate-limited with a raised cap of `Math.max(1000, maxRequests * 10)`
and `initialize` with `Math.max(100, maxRequests * 5)`, so a manifest-fetch flood
cannot DoS the server while legitimate MCP clients (which call these once at
startup) are never blocked. Unchanged from prior behaviour.

## Effective-cap summary

| Scope | Effective cap |
|-------|--------------|
| Single isolate (`memory`) | `maxRequests` |
| Full deployment, `memory` | `N_isolates × maxRequests` (the bug  fixes) |
| Full deployment, `durable` | `maxRequests` (strict) |
| Full deployment, `kv` | `≈ maxRequests` (soft; small overshoot possible) |
| `tools/list` | `max(1000, maxRequests × 10)` |
| Pre-auth gate (per source) | `300 / 60s` default |

---

## Wrangler binding spec — handed to 

 owns every `wrangler.toml`. To enable the Durable-Object limiter on a
Worker,  must add the following (and the Worker entrypoint must **re-export
the `RateLimiter` class** — see note below).

### `[[durable_objects.bindings]]` block (paste into each Worker's wrangler.toml)

```toml
#  distributed rate-limiter. The DO class lives in @hugr/kernel
# (packages/kernel/src/mcp/durable/RateLimiter.ts) and MUST be re-exported from
# this Worker's entry module (see src/index.ts) so `class_name` resolves.
[[durable_objects.bindings]]
name       = "RATE_LIMITER"      # → ServerConfig.rateLimitStrategy.binding
class_name = "RateLimiter"

# A migration is required the first time a DO class is introduced.
[[migrations]]
tag         = "v1-rate-limiter"
new_classes = ["RateLimiter"]
```

Per-env (`[env.dev]`, `[env.staging]`, `[env.prod]`) wrangler does **not** inherit
top-level `[[durable_objects.bindings]]`; repeat the binding block under each env
that should enforce the global cap (or rely on the memory fallback for `dev`).

### Worker entrypoint re-export (the Worker package, NOT kernel — /host)

CF requires the DO class to be exported from the script `main` points at:

```ts
// src/index.ts
export { RateLimiter } from "@hugr/kernel/mcp";
```

### Server wiring (the Worker's createServer call — host)

```ts
createServer({
  // …existing config…
  rateLimitStrategy: { kind: "durable", binding: "RATE_LIMITER" },
  preAuthGate: true, // optional coarse anti-flood gate before auth
});
```

### Optional: KV variant

If a host prefers the cheaper, best-effort KV backend instead of a DO:

```toml
[[kv_namespaces]]
binding = "RL_KV"
id      = "<kv-namespace-id>"   # from: wrangler kv namespace create RL_KV
```

```ts
rateLimitStrategy: { kind: "kv", binding: "RL_KV" }
```

## Testing the distributed property

`packages/kernel/test/mcp/rate-limit-distributed.test.ts` reproduces the isolate
topology: **two** `createServer` instances (two isolates, each with its own
per-instance memory store) share **one** `RateLimiter` DO via the same `env`
namespace. It asserts the combined accepted requests across both isolates equals
`maxRequests` (strict global cap) — **not** `2 × maxRequests` (the per-isolate
bug that `server-w12-rl-isolation.test.ts` deliberately exhibits for the memory
backend). Also covered: isolate-switch bypass attempt, global window reset, the
DO `fetch` protocol, the KV backend, the factory fallback, and the pre-auth gate.
