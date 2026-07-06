# @hugr/aws-dynamodb

AWS MCP toolkit — 13 tools covering DynamoDB.

## Tools provided (13)

| Tool | Description | Tier |
|---|---|---|
| `aws_dynamodb_backup_compliance_check` | Verifies DynamoDB table backup compliance including point-in-time recovery ... | free |
| `aws_dynamodb_capacity_utilization_audit` | Reports provisioned RCU/WCU and a config heuristic per table. Does not read consumed capacity or throttling (no CloudWatch metrics). | free |
| `aws_dynamodb_contributor_insights_audit` | Checks DynamoDB Contributor Insights status for tables and GSIs. Use during... | free |
| `aws_dynamodb_global_table_topology` | Describes DynamoDB Global Table replication configuration across regions. U... | free |
| `aws_dynamodb_kinesis_destination_check` | Verifies DynamoDB table Kinesis Data Streams destination configuration for ... | free |
| `aws_dynamodb_stream_status_check` | Checks DynamoDB stream configuration and shard status for a given table. Us... | free |
| `aws_dynamodb_table_cost_optimizer` | Analyzes DynamoDB table billing mode, capacity, and usage for cost optimiza... | free |
| `aws_dynamodb_table_health_snapshot` | Snapshots DynamoDB table health including status, item count, size, and rep... | free |
| `aws_dynamodb_table_list_overview` | Lists all DynamoDB tables in the account with their status and billing mode... | free |
| `aws_dynamodb_table_scaling_review` | Reviews DynamoDB auto-scaling policies for tables and GSIs including target... | free |
| `aws_dynamodb_table_schema_inspector` | Inspects DynamoDB table key schema, attribute definitions, and GSI/LSI conf... | free |
| `aws_dynamodb_tag_compliance_check` | Checks DynamoDB tables for required cost allocation and governance tags. Us... | free |
| `aws_dynamodb_ttl_configuration_audit` | Audits DynamoDB TTL configuration for tables to verify automatic item expir... | free |

> Descriptions are truncated for readability. Consume `packages/aws-dynamodb/dist/manifest.json` for the full schema (parameters, descriptions, required scopes).

## Install

Add to your MCP client configuration:

```json
{
  "mcpServers": {
    "hugr-aws-dynamodb": {
      "url": "https://hugr-aws-dynamodb.<cf-account>.workers.dev",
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
