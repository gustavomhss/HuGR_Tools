# @hugr/monitors

Datadog MCP toolkit — 16 tools covering monitors and alerts.

## Tools provided (16)

| Tool | Description | Tier |
|---|---|---|
| `downtime_detail` | Retrieve full details for a specific Datadog downtime by downtime ID string... | premium |
| `downtime_list` | List Datadog downtimes (maintenance windows) with optional filter for curre... | premium |
| `monitor_config_policies` | List all monitor configuration policies active in your Datadog organization... | premium |
| `monitor_deletability` | Check whether specific monitors can be safely deleted by verifying dependen... | premium |
| `monitor_detail` | Retrieve full configuration details for a specific Datadog monitor by numer... | free |
| `monitor_downtimes` | List all downtimes affecting a specific monitor by numeric monitor ID. Retu... | premium |
| `monitor_groups` | Search monitor group status by query filter. Returns CSV with monitor_id, m... | free |
| `monitor_list` | Search and list Datadog monitors by query string or tags. Returns CSV with ... | free |
| `monitor_notification_rules` | List all monitor notification rules configured in your Datadog organization... | premium |
| `monitor_templates` | List all monitor templates available in your Datadog organization. Returns ... | premium |
| `slo_corrections` | List all status corrections applied to a specific SLO. Returns CSV with id,... | premium |
| `slo_deletability` | Check whether specific SLOs can be safely deleted by verifying dependencies... | premium |
| `slo_detail` | Retrieve detailed information about a specific SLO including current status... | premium |
| `slo_history` | Retrieve historical SLO performance data over a specified timeframe. Return... | premium |
| `slo_list` | Search and list Datadog Service Level Objectives with optional query and ta... | free |
| `slo_report` | Check the status of a pre-existing SLO report by report ID. SLO reports are... | premium |

> Descriptions are truncated for readability. Consume `packages/monitors/dist/manifest.json` for the full schema (parameters, descriptions, required scopes).

## Install

Add to your MCP client configuration:

```json
{
  "mcpServers": {
    "hugr-monitors": {
      "url": "https://hugr-monitors.<cf-account>.workers.dev",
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

- `downtime_detail`
- `downtime_list`
- `monitor_config_policies`
- `monitor_deletability`
- `monitor_downtimes`
- `monitor_notification_rules`
- `monitor_templates`
- `slo_corrections`
- `slo_deletability`
- `slo_detail`
- `slo_history`
- `slo_report`

## Development

- `pnpm test` — run unit tests
- `pnpm typecheck` — TypeScript type check
- `pnpm dev` — `wrangler dev` local server

## Reference

- Credential model: [`docs/secrets/CREDENTIALS.md`](../../docs/secrets/CREDENTIALS.md)
- Architecture: [`docs/architecture/ADR-001-modular-monolith.md`](../../docs/architecture/ADR-001-modular-monolith.md)
- Kernel spec: [`docs/architecture/KERNEL_SPEC.md`](../../docs/architecture/KERNEL_SPEC.md)
- Deployment: [`docs/DEPLOYMENT.md`](../../docs/DEPLOYMENT.md)
