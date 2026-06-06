# @hugr/aws-management

AWS MCP toolkit — 8 tools covering CloudFormation + ServiceCatalog + Support.

## Tools provided (8)

| Tool | Description | Tier |
|---|---|---|
| `aws_management_changeset_review` | Reviews a CloudFormation change set to summarize planned resource additions... | free |
| `aws_management_service_catalog_portfolio` | Lists AWS Service Catalog portfolios and their product counts. Use during g... | free |
| `aws_management_stack_drift_detection` | Detects CloudFormation stack resource drift by comparing deployed resource ... | free |
| `aws_management_stack_failure_triage` | Diagnoses CloudFormation stack failure events with resource status reasons ... | free |
| `aws_management_stack_inventory` | Inventories all CloudFormation stacks with their status, creation date, and... | free |
| `aws_management_stack_resource_audit` | Lists all resources in a CloudFormation stack with their physical IDs and c... | free |
| `aws_management_trusted_advisor_checks` | Lists all available Trusted Advisor checks with their category and metadata... | free |
| `aws_management_trusted_advisor_recommendations` | Retrieves AWS Trusted Advisor check recommendations for cost, security, and... | free |

> Descriptions are truncated for readability. Consume `packages/aws-management/dist/manifest.json` for the full schema (parameters, descriptions, required scopes).

## Install

Add to your MCP client configuration:

```json
{
  "mcpServers": {
    "hugr-aws-management": {
      "url": "https://hugr-aws-management.<cf-account>.workers.dev",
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
