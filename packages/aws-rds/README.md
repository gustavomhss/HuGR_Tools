# @hugr/aws-rds

AWS MCP toolkit — 12 tools covering RDS.

## Tools provided (12)

| Tool | Description | Tier |
|---|---|---|
| `aws_rds_db_backup_compliance` | Verifies RDS instance and cluster backup retention configuration. Use for d... | free |
| `aws_rds_db_cluster_topology` | Describes RDS Aurora cluster member configuration including writer, readers... | free |
| `aws_rds_db_cost_optimizer` | Analyzes RDS instance types and storage allocation for cost optimization op... | free |
| `aws_rds_db_event_log` | Retrieves RDS event log entries for instances and clusters. Use during inci... | free |
| `aws_rds_db_instance_health` | Reports RDS instance health including status, pending maintenance, and Clou... | free |
| `aws_rds_db_instance_list` | Lists RDS DB instances with their engine, status, multi-AZ configuration, a... | free |
| `aws_rds_db_log_files` | Lists available RDS DB log files with their size and last write time. Use d... | free |
| `aws_rds_db_maintenance_forecast` | Retrieves RDS pending maintenance actions and their scheduled application w... | free |
| `aws_rds_db_parameter_groups` | Lists RDS parameter groups with their family and associated instance counts... | free |
| `aws_rds_db_security_audit` | Audits RDS instance security settings including encryption, IAM auth, publi... | free |
| `aws_rds_db_snapshot_inventory` | Inventories RDS and Aurora snapshots with their type, creation time, and st... | free |
| `aws_rds_db_subnet_groups` | Lists RDS DB subnet groups and their constituent subnets across AZs. Use du... | free |

> Descriptions are truncated for readability. Consume `packages/aws-rds/dist/manifest.json` for the full schema (parameters, descriptions, required scopes).

## Install

Add to your MCP client configuration:

```json
{
  "mcpServers": {
    "hugr-aws-rds": {
      "url": "https://hugr-aws-rds.<cf-account>.workers.dev",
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
