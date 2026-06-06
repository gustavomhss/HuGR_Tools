# @hugr/aws-ml

AWS MCP toolkit — 6 tools covering SageMaker.

## Tools provided (6)

| Tool | Description | Tier |
|---|---|---|
| `aws_ml_sagemaker_endpoint_health` | Reports SageMaker endpoint status, production variant configuration, and fa... | free |
| `aws_ml_sagemaker_feature_store` | Lists SageMaker feature groups with name, status, and creation date. With f... | free |
| `aws_ml_sagemaker_model_inventory` | Inventories SageMaker models with their creation date and container image d... | free |
| `aws_ml_sagemaker_notebook_audit` | Audits SageMaker notebook instance configuration including instance type, e... | free |
| `aws_ml_sagemaker_pipeline_status` | Retrieves SageMaker pipeline execution status and step-level outcomes. Use ... | free |
| `aws_ml_sagemaker_training_jobs` | Lists SageMaker training jobs with their status, algorithm, and failure rea... | free |

> Descriptions are truncated for readability. Consume `packages/aws-ml/dist/manifest.json` for the full schema (parameters, descriptions, required scopes).

## Install

Add to your MCP client configuration:

```json
{
  "mcpServers": {
    "hugr-aws-ml": {
      "url": "https://hugr-aws-ml.<cf-account>.workers.dev",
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
