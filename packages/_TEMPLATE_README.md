# @hugr/<pkg>

<one-line description: what this toolkit covers>

## Tools provided (N)

| Tool | Description | Tier |
|---|---|---|
| `tool_name` | One-line description (≤ 80 chars) | free / premium |

## Install

Add to your MCP client configuration:

```json
{
  "mcpServers": {
    "hugr-<pkg>": {
      "url": "https://hugr-<pkg>.<cf-account>.workers.dev",
      "headers": { "Authorization": "Bearer <your-hugr-token>" }
    }
  }
}
```

Or consume `packages/<pkg>/dist/manifest.json` to introspect tools programmatically.

## Configuration

| Env var | Required? | Purpose |
|---|---|---|
| `PROVIDER_TOKEN` | yes | API token for the provider. Obtain from provider dashboard. |
| `HUGR_DEV_MODE` | no | Set to `"true"` to bypass auth for local development. |

## Premium tools

Tools marked **premium** require a paid HuGR plan (pro / team / enterprise).
Free-tier callers receive a `plan_required` error.

## Development

- `pnpm test` — run unit tests
- `pnpm typecheck` — TypeScript type check
- `pnpm dev` — `wrangler dev` local server

## Reference

- Architecture: `docs/architecture/ADR-001-modular-monolith.md`
- Kernel spec: `docs/architecture/KERNEL_SPEC.md`
- Deployment: `docs/DEPLOYMENT.md`
