# ADR-001 — Modular monolith with shared kernel + per-provider modules

**Status:** Accepted — 2026-05-28
**Authors:** techlead session

## Context

The repo contains ~40 MCP toolkits (Cloudflare, Stripe, AWS×26, Sentry, Supabase, PagerDuty, Vercel, plus the Datadog family). Each toolkit today is a self-contained Cloudflare Worker that re-implements the same infrastructure: HTTP client with retry + circuit breaker, output formatter, error taxonomy, sanitization, MCP JSON-RPC server, auth + rate limit. The duplication is massive: **33 copies** each of `client.ts`, `formatter/output.ts`, `formatter/errors.ts`, `constants.ts`.

The toolkits will plug into the **the host** (Python/FastMCP host) as a new feature — a set of `MCP_TOOL` modules discovered by convention. the host tools are *auth-bonded at the edge*: a tool is auth-agnostic; the host validates the license against the introspection endpoint and gates the session by `plan` + `scopes`. The toolkits must follow the same model.

## Decision

Adopt a **modular monolith** with one shared kernel and one module per provider. Costuram-se portas (ports & adapters) **apenas nas bordas** que importam: `Identity` (preenchida pelo veículo/host), `Http`, `Clock`. O resto é composição direta.

```
packages/
  kernel/                  # @hugr/kernel — shared infrastructure (this is the new core)
    src/
      ports/               # Identity, Clock — abstract, injected
      http/                # BaseHttpClient + retry + circuitBreaker (provider-agnostic)
      formatter/           # output, errors (ToolExecutionError), sanitize
      mcp/                 # createServer (JSON-RPC), CORS, listTools
      tool/                # ToolModule contract, registry helpers
      index.ts             # public exports

  cloudflare/  stripe/  aws-*/  sentry/  ...   # per-provider modules
    src/
      adapter/             # provider HTTP client (extends BaseHttpClient)
      tools/tl_*/          # vertical slice: handler + schema + types + test
      manifest.ts          # ToolModule[] — what this module exposes
      index.ts             # workers entry: createServer({ ...manifest, buildProvider, identity })
```

### Rationale (vs. alternatives)

| Style | Verdict | Why |
|---|---|---|
| Event-driven | rejected | Tools are synchronous request/response. No streams, queues or shared state. Adds infra for a problem we don't have. |
| Hexagonal *per tool* | rejected | domain/application/infra inside each tool is ceremony. A tool is "fetch from provider → synthesize → format." |
| Horizontal layering inside each package | rejected (status quo) | Generates the current 33-copy duplication of infra. Wrong axis. |
| **Modular monolith + costura hexagonal only at the edges** | **accepted** | One workspace, one kernel, vertical slice per tool, ports only where injection actually matters (identity from the vehicle). |

### Key invariants

1. **Tools never import `process.env` or env vars directly.** They receive everything via `ToolContext`.
2. **Tools never import `auth`, `rateLimit`, or any "user/tier" logic.** Identity is a port injected by the host (today: Worker; tomorrow: the host).
3. **Tools never define their own JSON-RPC, CORS, or MCP boilerplate.** They are pure: `(input, ctx) => Promise<ToolResult>`.
4. **Provider client lives in `adapter/`** and extends `BaseHttpClient` from the kernel. Provider-specific response envelope, error parsing, auth header — that's the only provider-aware code in the module.
5. **`manifest.ts` is the integration surface.** Lists the `ToolModule[]` the package exposes. When we plug into the host, the manifest is what gets bridged to `MCP_TOOL` entries.
6. **Tier/plan gating is policy, not implementation.** A tool may declare `premium: true` in its `ToolModule`; the kernel enforces by reading `ctx.identity.user.plan`. No `if (tier === "free") ...` inside handlers.

### Naming

- Kernel package: `@hugr/kernel` at `packages/kernel/`.
- Existing `@hugr-datadog/core` (Datadog family tools) stays as-is — different concern, not a kernel.
- New provider packages keep `@hugr/<provider>`.

## Consequences

**Positive**
- Eliminates ~33× duplication of `client.ts`/`formatter/*`/`constants.ts`.
- Plugging into the host becomes a thin bridge per module (`manifest.ts` → `MCP_TOOL[]`).
- Swapping identity (inline JWT today → the introspection endpoint tomorrow) is a one-file change in the host.
- Per-tool unit tests stay valid; they already only depend on the handler + a mocked ctx.

**Negative**
- One refactor wave across ~40 packages. Mitigated by the L2 parallel-agents plan with worktrees.
- The Datadog family (`apm`, `logs`, `monitors`, `dashboards`) uses a different (flat) layout — separate adaptation step.

## See also

- [`KERNEL_SPEC.md`](./KERNEL_SPEC.md) — exact contracts and type signatures.
- [`MIGRATION_PLAYBOOK.md`](./MIGRATION_PLAYBOOK.md) — step-by-step for migrating one package; the briefing for L2 agents.
