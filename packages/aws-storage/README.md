# @hugr/aws-storage

AWS MCP toolkit — 7 tools covering EFS.

## Tools provided (7)

| Tool | Description | Tier |
|---|---|---|
| `aws_storage_access_point_audit` | Audits EFS access points including their POSIX user, root directory, and cl... | free |
| `aws_storage_filesystem_backup_compliance` | Verifies EFS file system backup policy status and last backup completion. U... | free |
| `aws_storage_filesystem_inventory` | Inventories Amazon EFS file systems with their performance mode, throughput... | free |
| `aws_storage_filesystem_lifecycle_policy` | Retrieves EFS lifecycle policies controlling transition to Infrequent Acces... | free |
| `aws_storage_filesystem_throughput_mode` | Checks EFS file system throughput mode and provisioned throughput settings.... | free |
| `aws_storage_mount_target_health` | Reports EFS mount target availability and network interface status per AZ. ... | free |
| `aws_storage_replication_status` | Reports EFS replication configuration and destination file system status fo... | free |

> Descriptions are truncated for readability. Consume `packages/aws-storage/dist/manifest.json` for the full schema (parameters, descriptions, required scopes).

## Install

Add to your MCP client configuration:

```json
{
  "mcpServers": {
    "hugr-aws-storage": {
      "url": "https://hugr-aws-storage.<cf-account>.workers.dev",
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
