# @hugr/aws-batch

AWS MCP toolkit — 6 tools covering Batch.

## Tools provided (6)

| Tool | Description | Tier |
|---|---|---|
| `aws_batch_capacity_review` | Reviews AWS Batch compute environment capacity against active and pending j... | free |
| `aws_batch_compute_environment_status` | Describes AWS Batch compute environment configuration including instance ty... | free |
| `aws_batch_failed_job_triage` | Retrieves failed AWS Batch jobs with exit codes and status reasons for a gi... | free |
| `aws_batch_job_definition_inventory` | Inventories AWS Batch job definitions with their container image, resource ... | free |
| `aws_batch_job_queue_health` | Checks AWS Batch job queue status, compute environment bindings, and schedu... | free |
| `aws_batch_scheduling_policy_audit` | Audits AWS Batch scheduling policies and their fair-share configuration. Us... | free |

> Descriptions are truncated for readability. Consume `packages/aws-batch/dist/manifest.json` for the full schema (parameters, descriptions, required scopes).

## Install

Add to your MCP client configuration:

```json
{
  "mcpServers": {
    "hugr-aws-batch": {
      "url": "https://hugr-aws-batch.<cf-account>.workers.dev",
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
