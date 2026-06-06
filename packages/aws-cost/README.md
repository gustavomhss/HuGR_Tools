# @hugr/aws-cost

AWS MCP toolkit — 11 tools covering CostExplorer + Organizations.

## Tools provided (11)

| Tool | Description | Tier |
|---|---|---|
| `aws_cost_account_compliance_check` | Checks AWS Organizations accounts for compliance with tagging and governanc... | free |
| `aws_cost_account_structure_overview` | Summarizes the AWS Organizations account structure including management acc... | free |
| `aws_cost_anomaly_detection` | Retrieves Cost Explorer anomaly detection alerts and their estimated impact... | free |
| `aws_cost_forecast` | Generates a Cost Explorer spend forecast for the next 30-90 days based on h... | free |
| `aws_cost_monthly_cost_breakdown` | Retrieves AWS Cost Explorer monthly spend broken down by service or linked ... | free |
| `aws_cost_ou_hierarchy_map` | Lists direct child OUs and direct account children of a single AWS Organiza... | free |
| `aws_cost_reserved_instance_utilization` | Analyzes Reserved Instance utilization and coverage rates across the accoun... | free |
| `aws_cost_savings_plan_coverage` | Reports Savings Plan coverage and utilization rates across compute spend. U... | free |
| `aws_cost_scp_policy_audit` | Audits Service Control Policies attached to OUs and accounts across the org... | free |
| `aws_cost_service_cost_trend` | Tracks AWS service cost trends over multiple months using Cost Explorer. Us... | free |
| `aws_cost_tag_cost_allocation` | Analyzes AWS spend grouped by cost allocation tags using Cost Explorer. Use... | free |

> Descriptions are truncated for readability. Consume `packages/aws-cost/dist/manifest.json` for the full schema (parameters, descriptions, required scopes).

## Install

Add to your MCP client configuration:

```json
{
  "mcpServers": {
    "hugr-aws-cost": {
      "url": "https://hugr-aws-cost.<cf-account>.workers.dev",
      "headers": { "Authorization": "Bearer <your-hugr-token>" }
    }
  }
}
```

## Configuration

**Credential model: BYOK (bring-your-own-key).** AWS credentials are **not** worker
env vars — each caller sends their own credentials in per-request HTTP headers, and the worker
**fails closed** (`"Missing AWS credentials"`) when a required header (`AWS-ACCESS-KEY-ID` / `AWS-SECRET-ACCESS-KEY` / `AWS-REGION`) is
absent. Nothing is stored on the worker.

| Header | How supplied | Required? | Purpose |
|---|---|---|---|
| `AWS-ACCESS-KEY-ID` | per-request HTTP header (BYOK) | yes | AWS access key ID. Read-only IAM credentials are recommended. |
| `AWS-SECRET-ACCESS-KEY` | per-request HTTP header (BYOK) | yes | AWS secret access key. |
| `AWS-REGION` | per-request HTTP header (BYOK) | yes | AWS region (e.g. `us-east-1`). |
| `AWS-SESSION-TOKEN` | per-request HTTP header (BYOK) | no | AWS session token, for temporary/STS credentials. |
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
