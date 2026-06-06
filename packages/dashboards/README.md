# @hugr/dashboards

Datadog MCP toolkit — 12 tools covering dashboards.

## Tools provided (12)

| Tool | Description | Tier |
|---|---|---|
| `dashboard_deleted` | List recently deleted Datadog dashboards with pagination. Returns CSV with ... | premium |
| `dashboard_detail` | Retrieve full configuration details for a specific Datadog dashboard by das... | free |
| `dashboard_embed_detail` | Retrieve full details for a specific embeddable graph by embed ID string. R... | premium |
| `dashboard_embeds` | List all embeddable graph objects in your Datadog organization. Returns CSV... | premium |
| `dashboard_list` | List all Datadog dashboards with pagination. Returns CSV with id, title, la... | free |
| `dashboard_list_detail` | Retrieve full details for a specific dashboard list by numeric list ID. Ret... | premium |
| `dashboard_list_items` | List all dashboards contained within a specific dashboard list by numeric l... | premium |
| `dashboard_lists` | List all dashboard list objects configured in your Datadog organization. Re... | premium |
| `dashboard_shared` | Retrieve sharing configuration for a publicly shared dashboard by its shari... | premium |
| `dashboard_shared_invites` | List invitations for a specific shared dashboard by sharing token. Returns ... | premium |
| `dashboard_template_vars` | Extract all template variables defined in a Datadog dashboard. Returns CSV ... | premium |
| `dashboard_widgets` | Extract and flatten all widgets from a Datadog dashboard into a structured ... | free |

> Descriptions are truncated for readability. Consume `packages/dashboards/dist/manifest.json` for the full schema (parameters, descriptions, required scopes).

## Install

Add to your MCP client configuration:

```json
{
  "mcpServers": {
    "hugr-dashboards": {
      "url": "https://hugr-dashboards.<cf-account>.workers.dev",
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

- `dashboard_deleted`
- `dashboard_embed_detail`
- `dashboard_embeds`
- `dashboard_list_detail`
- `dashboard_list_items`
- `dashboard_lists`
- `dashboard_shared`
- `dashboard_shared_invites`
- `dashboard_template_vars`

## Development

- `pnpm test` — run unit tests
- `pnpm typecheck` — TypeScript type check
- `pnpm dev` — `wrangler dev` local server

## Reference

- Credential model: [`docs/secrets/CREDENTIALS.md`](../../docs/secrets/CREDENTIALS.md)
- Architecture: [`docs/architecture/ADR-001-modular-monolith.md`](../../docs/architecture/ADR-001-modular-monolith.md)
- Kernel spec: [`docs/architecture/KERNEL_SPEC.md`](../../docs/architecture/KERNEL_SPEC.md)
- Deployment: [`docs/DEPLOYMENT.md`](../../docs/DEPLOYMENT.md)
