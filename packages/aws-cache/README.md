# @hugr/aws-cache

AWS MCP toolkit — 6 tools covering ElastiCache + Redshift.

## Tools provided (6)

| Tool | Description | Tier |
|---|---|---|
| `aws_cache_cluster_health` | Reports ElastiCache cluster and replication group health including node sta... | free |
| `aws_cache_parameter_audit` | Audits ElastiCache parameter groups for non-default settings across all cac... | free |
| `aws_cache_redshift_cluster_status` | Describes Amazon Redshift cluster status, node configuration, and maintenan... | free |
| `aws_cache_redshift_query_performance` | Inventories Redshift cluster nodes and reserved-node coverage/pricing. Does not read query data or cluster performance metrics. | free |
| `aws_cache_redshift_snapshot_compliance` | Lists Amazon Redshift snapshots and verifies retention compliance for each ... | free |
| `aws_cache_security_review` | Reviews ElastiCache cluster security settings including encryption-at-rest,... | free |

> Descriptions are truncated for readability. Consume `packages/aws-cache/dist/manifest.json` for the full schema (parameters, descriptions, required scopes).

## Install

Add to your MCP client configuration:

```json
{
  "mcpServers": {
    "hugr-aws-cache": {
      "url": "https://hugr-aws-cache.<cf-account>.workers.dev",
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
