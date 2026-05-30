# Rate-limit policy

> See also: [KERNEL_SPEC](./KERNEL_SPEC.md), [HANDOFF_CHECKLIST](../handoff/HANDOFF_CHECKLIST.md)

## Implementation

The kernel uses an in-memory `Map<userId, RateLimitEntry>` inside each
`createServer` closure in `packages/kernel/src/mcp/server.ts`. Default
policy: 100 requests / 60s per user.

**W12-RL-CLOSURE**: the store was previously at module scope, causing
cross-server quota collision when 2+ `createServer` instances ran in the
same Node process (BENCH-EVIL-2 S13 HIGH). It is now declared inside the
`createServer` function body: each `ServerInstance` has its own isolated
`Map`. Production (CF Workers, single isolate) is unaffected.

## CF Worker isolate semantics — KNOWN LIMITATION

CF Workers run requests across **multiple isolates**. Each isolate has its
own module-level state. The `rateLimitStore` (`Map<userId, RateLimitEntry>`)
lives at module scope and is therefore **per-isolate, not global across the
deployment**.

**Implication**: a user spamming requests can effectively bypass the cap by
hitting different isolates. The actual cap-per-user across a deployment is
`N_isolates × maxRequests`. For a typical deployment with ~10 isolates, that
is 1000 req/60s per user — 10× the nominal cap.

This is a structural consequence of CF Workers' shared-nothing isolation model.
It is **not a bug in the kernel** — it is a deployment topology concern that
must be resolved at the infrastructure layer if strict global caps are required.

## Mitigation (if global rate-limit needed)

For strict per-user cap across isolates, the host must inject a Durable Object
or KV-backed rate-limit store via `extras` and override the default check in
the identity provider. Not currently implemented; documented as an HOST
follow-up if and when needed.

Steps to implement:
1. Create a Durable Object class (`RateLimiter`) backed by `this.storage`.
2. In the `IdentityProvider.authenticate` hook, call the DO before returning
   the `User` object.
3. Pass the DO binding to the Worker via `extras` in `wrangler.toml`.

## tools/list exemption

W8-KERNEL-RESILIENCE: `tools/list` is rate-limited with a raised cap of
`Math.max(1000, maxRequests * 10)` so a manifest-fetch flood does not DoS
the server, but legitimate MCP clients (which call `tools/list` once at
startup) are never blocked.

## Summary table

| Scope | Effective cap |
|-------|--------------|
| Single isolate | `maxRequests` (default 100 req/60s) |
| Full deployment (N isolates, no DO) | `N × maxRequests` (not bounded) |
| Full deployment (with Durable Object) | `maxRequests` (strictly enforced) |
| `tools/list` | `max(1000, maxRequests × 10)` per isolate |
