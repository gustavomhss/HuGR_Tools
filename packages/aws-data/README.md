# @hugr/aws-data

AWS MCP toolkit — 10 tools covering Athena + EMR + Glue.

## Tools provided (10)

| Tool | Description | Tier |
|---|---|---|
| `aws_data_athena_data_catalog` | Lists Amazon Athena data catalogs and their registered types for federated ... | free |
| `aws_data_athena_query_performance` | Analyzes Amazon Athena query execution history for scan sizes and execution... | free |
| `aws_data_athena_workgroup_usage` | Summarizes Amazon Athena workgroup configuration, data scan limits, and que... | free |
| `aws_data_emr_cluster_health` | Lists EMR clusters filtered by state with name, release label, normalized i... | free |
| `aws_data_emr_instance_fleet_status` | Describes Amazon EMR instance fleet composition, target capacities, and pro... | free |
| `aws_data_emr_step_failure_triage` | Retrieves failed Amazon EMR step details including failure reason and log r... | free |
| `aws_data_glue_catalog_audit` | Audits the AWS Glue Data Catalog for database and table counts across all r... | free |
| `aws_data_glue_crawler_status` | Reports AWS Glue crawler configuration, last run status, and discovered tab... | free |
| `aws_data_glue_etl_failure_triage` | Diagnoses failed AWS Glue ETL job runs with error messages and execution de... | free |
| `aws_data_glue_job_inventory` | Inventories AWS Glue ETL jobs with their worker type, capacity, and last ru... | free |

> Descriptions are truncated for readability. Consume `packages/aws-data/dist/manifest.json` for the full schema (parameters, descriptions, required scopes).

## Install

Add to your MCP client configuration:

```json
{
  "mcpServers": {
    "hugr-aws-data": {
      "url": "https://hugr-aws-data.<cf-account>.workers.dev",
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
