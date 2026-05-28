# @hugr/kernel

Shared infrastructure for ~40 HuGR MCP toolkits. Provider-agnostic.

## Modules

- `@hugr/kernel/ports` — `IdentityProvider`, `User`, `Clock`
- `@hugr/kernel/http` — `BaseHttpClient`, `withRetry`, `CircuitBreaker`, `HttpError`
- `@hugr/kernel/formatter` — `ToolExecutionError`, `handleError`, `formatCSV`, `enforceTokenBudget`
- `@hugr/kernel/tool` — `ToolModule`, `ToolContext`, `ToolResult`
- `@hugr/kernel/mcp` — `createServer`, JSON-RPC types
- `@hugr/kernel/identity` — `inlineJwtIdentity`

## Usage

```ts
import { createServer } from "@hugr/kernel/mcp";
import { inlineJwtIdentity } from "@hugr/kernel/identity";

export const server = createServer({
  name: "hugr-myprovider",
  version: "1.0.0",
  identity: inlineJwtIdentity({ headerName: "Authorization" }),
  tools,
  buildProvider: (user, env) => new MyAdapter({ token: String(env.API_TOKEN) }),
});
```

See `docs/architecture/KERNEL_SPEC.md` for the full contract.
