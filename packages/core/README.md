# @hugr/core

Datadog MCP toolkit — 15 tools covering core metrics and infrastructure.

## Tools provided (15)

| Tool | Description | Tier |
|---|---|---|
| `compare_periods` | Compares metrics between two time periods for the same service. Useful for ... | free |
| `cost_analysis` | Shows estimated Datadog cost breakdown by service: hosts, custom metrics, l... | free |
| `dependency_map` | Shows the dependency graph of a service: upstream services it depends on an... | free |
| `deploy_impact` | Analyzes the impact of a specific deployment by comparing metrics, errors, ... | free |
| `detect_anomalies` | Detects statistical anomalies in service metrics using sigma deviation from... | free |
| `error_analysis` | Groups errors by root cause using temporal correlation and deployment info,... | free |
| `forecast_risk` | Identifies services at risk based on metric trends: SLO budget burn rates, ... | free |
| `incident_timeline` | Builds a unified chronological timeline of an incident by correlating all s... | free |
| `oncall_brief` | Generates a consolidated on-call handoff briefing: what happened during the... | free |
| `root_cause` | Collects and correlates data from ALL available Datadog sources for a servi... | free |
| `service_health` | Returns a health snapshot of a service: current metrics (latency, errors, t... | free |
| `slo_status` | Shows SLO status for a service: target vs current, error budget remaining, ... | free |
| `slow_endpoints` | Ranks the slowest endpoints of a service by p99 latency, with delta vs 24h ... | free |
| `suggest_monitors` | Analyzes monitoring coverage for a service by comparing metrics tracked in ... | free |
| `what_changed` | Returns all recent changes for a service: deployments, config changes, feat... | free |

> Descriptions are truncated for readability. Consume `packages/core/dist/manifest.json` for the full schema (parameters, descriptions, required scopes).

## Install

Add to your MCP client configuration:

```json
{
  "mcpServers": {
    "hugr-core": {
      "url": "https://hugr-core.<cf-account>.workers.dev",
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

All tools in this package are available to free-tier callers.

## Development

- `pnpm test` — run unit tests
- `pnpm typecheck` — TypeScript type check
- `pnpm dev` — `wrangler dev` local server

## Reference

- Credential model: [`docs/secrets/CREDENTIALS.md`](../../docs/secrets/CREDENTIALS.md)
- Architecture: [`docs/architecture/ADR-001-modular-monolith.md`](../../docs/architecture/ADR-001-modular-monolith.md)
- Kernel spec: [`docs/architecture/KERNEL_SPEC.md`](../../docs/architecture/KERNEL_SPEC.md)
- Deployment: [`docs/DEPLOYMENT.md`](../../docs/DEPLOYMENT.md)
