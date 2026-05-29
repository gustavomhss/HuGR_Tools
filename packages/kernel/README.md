# @hugr/kernel

Shared infrastructure for all HuGR MCP toolkits. Provider-agnostic runtime that every
toolkit package imports. Not a toolkit itself — exposes no tools to end users.

## Role

`@hugr/kernel` is the foundation layer for all 40+ HuGR toolkit packages. It provides:

- **MCP server factory** (`createServer`) — JSON-RPC 2.0 dispatch, CORS, rate limiting
- **Identity providers** — pluggable auth (currently `inlineJwtIdentity`; `hugrAuthIdentity` upcoming)
- **HTTP base client** — retry, circuit breaker, timeout, error normalisation
- **Formatter utilities** — `ToolExecutionError`, `formatCSV`, `enforceTokenBudget`
- **Tool type contracts** — `ToolModule`, `ToolContext`, `ToolResult`
- **Port interfaces** — `IdentityProvider`, `User`, `Clock`

## Modules

| Export path | Contents |
|---|---|
| `@hugr/kernel/ports` | `IdentityProvider`, `User`, `Clock` |
| `@hugr/kernel/http` | `BaseHttpClient`, `withRetry`, `CircuitBreaker`, `HttpError` |
| `@hugr/kernel/formatter` | `ToolExecutionError`, `handleError`, `formatCSV`, `enforceTokenBudget` |
| `@hugr/kernel/tool` | `ToolModule`, `ToolContext`, `ToolResult` |
| `@hugr/kernel/mcp` | `createServer`, JSON-RPC types |
| `@hugr/kernel/identity` | `inlineJwtIdentity` |

## Usage

```ts
import { createServer } from "@hugr/kernel/mcp";
import { inlineJwtIdentity } from "@hugr/kernel/identity";
import { ToolExecutionError } from "@hugr/kernel/formatter";

export const server = createServer({
  name: "hugr-myprovider",
  version: "1.0.0",
  identity: inlineJwtIdentity({
    headerName: "Authorization",
    devModeEnvKey: "HUGR_DEV_MODE",
  }),
  tools,
  buildProvider: (user, env) => {
    const token = typeof env["MY_API_TOKEN"] === "string" ? env["MY_API_TOKEN"] : undefined;
    if (!token) throw new ToolExecutionError("auth_missing", "Missing API token.", "Set MY_API_TOKEN.");
    return new MyAdapter({ token });
  },
});
```

## Configuration

| Env var | Required? | Purpose |
|---|---|---|
| `HUGR_DEV_MODE` | no | Set to `"true"` to bypass HuGR auth for local development. |

## Development

- `pnpm test` — 70+ unit tests covering all kernel modules
- `pnpm typecheck` — TypeScript type check
- No `wrangler dev` — kernel is a library, not a Worker

## Reference

- Full contract: `docs/architecture/KERNEL_SPEC.md`
- Migration context: `docs/architecture/MIGRATION_PLAYBOOK.md`
- Architecture: `docs/architecture/ADR-001-modular-monolith.md`
