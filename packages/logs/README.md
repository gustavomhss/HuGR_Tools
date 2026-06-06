# @hugr/logs

Datadog MCP toolkit — 18 tools covering logs.

## Tools provided (18)

| Tool | Description | Tier |
|---|---|---|
| `log_analytics` | Run custom aggregation queries on Datadog logs. Accepts a query string, gro... | premium |
| `log_anomalies` | Detect anomalous log patterns by comparing current log activity against a h... | premium |
| `log_archive_roles` | List all roles that have read access to a specific log archive, identified ... | premium |
| `log_archives` | List all log archive destinations configured in your Datadog organization w... | premium |
| `log_custom_destinations` | List all custom log forwarding destinations configured in your Datadog orga... | premium |
| `log_errors` | Find error and critical-level logs for a specific service within a configur... | free |
| `log_facets` | Discover available log facets and their top values for a service. Returns C... | premium |
| `log_indexes` | List all configured log indexes in your Datadog organization with their ret... | premium |
| `log_metrics` | List all log-based metrics configured in your Datadog organization. Returns... | premium |
| `log_patterns` | Aggregate logs by message pattern to identify recurring log structures in a... | premium |
| `log_pipelines` | List configured log processing pipelines in your Datadog organization with ... | premium |
| `log_restriction_queries` | List all log restriction queries configured in your Datadog organization. R... | premium |
| `log_restriction_roles` | List all Datadog roles assigned to a specific log restriction query, identi... | premium |
| `log_search` | Search Datadog logs using flexible filters including query string, service ... | free |
| `log_tail` | Stream the most recent logs for a specific service, covering the last 5 min... | free |
| `log_to_trace` | Correlate logs with distributed traces for a service, linking log entries t... | premium |
| `log_user_restrictions` | List all log restriction queries that apply to a specific user, identified ... | premium |
| `log_volume` | Analyze log volume breakdown by service, source, and status level. Returns ... | premium |

> Descriptions are truncated for readability. Consume `packages/logs/dist/manifest.json` for the full schema (parameters, descriptions, required scopes).

## Install

Add to your MCP client configuration:

```json
{
  "mcpServers": {
    "hugr-logs": {
      "url": "https://hugr-logs.<cf-account>.workers.dev",
      "headers": { "Authorization": "Bearer <your-hugr-token>" }
    }
  }
}
```

## Configuration

**Credential model: BYOK (bring-your-own-key).** Datadog credentials are **not** worker
env vars — each caller sends their own credentials in per-request HTTP headers, and the worker
**fails closed** (`"Missing Datadog credentials"`) when a required header (`DD-API-KEY` / `DD-APPLICATION-KEY`) is
absent. Nothing is stored on the worker.

| Header | How supplied | Required? | Purpose |
|---|---|---|---|
| `DD-API-KEY` | per-request HTTP header (BYOK) | yes | Datadog API key. Datadog → Organization Settings → API Keys. |
| `DD-APPLICATION-KEY` | per-request HTTP header (BYOK) | yes | Datadog application key. Datadog → Organization Settings → Application Keys. |
| `DD-SITE` | per-request HTTP header (BYOK) | no | Datadog site; defaults to `datadoghq.com` (e.g. `datadoghq.eu`, `us3.datadoghq.com`). |
| `HUGR_DEV_MODE` | worker env | no | Set to `"true"` to bypass HuGR auth for local development only. |

## Premium tools

Tools marked **premium** require a paid HuGR plan (pro / team / enterprise). Free-tier callers receive a `plan_required` error.

- `log_analytics`
- `log_anomalies`
- `log_archive_roles`
- `log_archives`
- `log_custom_destinations`
- `log_facets`
- `log_indexes`
- `log_metrics`
- `log_patterns`
- `log_pipelines`
- `log_restriction_queries`
- `log_restriction_roles`
- `log_to_trace`
- `log_user_restrictions`
- `log_volume`

## Development

- `pnpm test` — run unit tests
- `pnpm typecheck` — TypeScript type check
- `pnpm dev` — `wrangler dev` local server

## Reference

- Credential model: [`docs/secrets/CREDENTIALS.md`](../../docs/secrets/CREDENTIALS.md)
- Architecture: [`docs/architecture/ADR-001-modular-monolith.md`](../../docs/architecture/ADR-001-modular-monolith.md)
- Kernel spec: [`docs/architecture/KERNEL_SPEC.md`](../../docs/architecture/KERNEL_SPEC.md)
- Deployment: [`docs/DEPLOYMENT.md`](../../docs/DEPLOYMENT.md)
