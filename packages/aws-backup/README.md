# @hugr/aws-backup

AWS MCP toolkit — 6 tools covering Backup + FSx + Glacier.

## Tools provided (6)

| Tool | Description | Tier |
|---|---|---|
| `aws_backup_fsx_filesystem_health` | Checks Amazon FSx file system status, storage capacity, and backup configur... | free |
| `aws_backup_glacier_vault_inventory` | Inventories S3 Glacier vaults including vault size and archive count. Use d... | free |
| `aws_backup_job_status` | Reports recent AWS Backup job status including completed, failed, and runni... | free |
| `aws_backup_plan_compliance` | Audits AWS Backup plans against their assigned resource selections and rule... | free |
| `aws_backup_recovery_point_audit` | Lists recovery points in an AWS Backup vault with creation time, resource A... | free |
| `aws_backup_vault_inventory` | Lists AWS Backup vaults with their recovery point counts and encryption set... | free |

> Descriptions are truncated for readability. Consume `packages/aws-backup/dist/manifest.json` for the full schema (parameters, descriptions, required scopes).

## Install

Add to your MCP client configuration:

```json
{
  "mcpServers": {
    "hugr-aws-backup": {
      "url": "https://hugr-aws-backup.<cf-account>.workers.dev",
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
