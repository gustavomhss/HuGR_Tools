# @hugr/apm

Datadog MCP toolkit — 17 tools covering APM.

## Tools provided (17)

| Tool | Description | Tier |
|---|---|---|
| `apm_retention_filters` | List all APM retention filters configured in your Datadog organization. Ret... | premium |
| `apm_service_list` | List all APM-instrumented services in a Datadog environment. Returns CSV wi... | free |
| `error_tracking_issues` | List error tracking issues for a service, grouped by error type and message... | premium |
| `external_calls` | Analyze external HTTP calls made by a service. Aggregates outbound HTTP spa... | premium |
| `latency_breakdown` | Break down where latency is spent in a service by span type. Aggregates spa... | premium |
| `p99_deep_dive` | Deep dive into p99 latency contributors for a service. Aggregates spans by ... | premium |
| `service_entry_spans` | List entry-point operations for a service with performance metrics. Filters... | premium |
| `service_operations` | List all operations (resources/endpoints) for a service with performance me... | premium |
| `slow_db_queries` | Find slow database queries within a service's traces. Searches for spans of... | premium |
| `span_analysis` | Analyze span type distribution for a service. Aggregates spans by type (web... | premium |
| `span_metrics` | List all span-based custom metrics configured in Datadog APM. Returns CSV w... | premium |
| `trace_comparison` | Compare two traces side-by-side to understand performance differences. Fetc... | premium |
| `trace_detail` | Retrieve the full span tree for a specific distributed trace by its trace_i... | free |
| `trace_errors` | Search for error traces in a service, optionally filtered by resource/endpo... | premium |
| `trace_map` | Visualize the service dependency graph for a specific trace. Fetches all sp... | premium |
| `trace_outliers` | Detect statistical outlier traces for a service. Computes mean and standard... | premium |
| `trace_search` | Search distributed traces across your Datadog APM instrumented services. Fi... | free |

> Descriptions are truncated for readability. Consume `packages/apm/dist/manifest.json` for the full schema (parameters, descriptions, required scopes).

## Install

Add to your MCP client configuration:

```json
{
  "mcpServers": {
    "hugr-apm": {
      "url": "https://hugr-apm.<cf-account>.workers.dev",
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

- `apm_retention_filters`
- `error_tracking_issues`
- `external_calls`
- `latency_breakdown`
- `p99_deep_dive`
- `service_entry_spans`
- `service_operations`
- `slow_db_queries`
- `span_analysis`
- `span_metrics`
- `trace_comparison`
- `trace_errors`
- `trace_map`
- `trace_outliers`

## Development

- `pnpm test` — run unit tests
- `pnpm typecheck` — TypeScript type check
- `pnpm dev` — `wrangler dev` local server

## Reference

- Credential model: [`docs/secrets/CREDENTIALS.md`](../../docs/secrets/CREDENTIALS.md)
- Architecture: [`docs/architecture/ADR-001-modular-monolith.md`](../../docs/architecture/ADR-001-modular-monolith.md)
- Kernel spec: [`docs/architecture/KERNEL_SPEC.md`](../../docs/architecture/KERNEL_SPEC.md)
- Deployment: [`docs/DEPLOYMENT.md`](../../docs/DEPLOYMENT.md)
