# @hugr/aws-ai

AWS MCP toolkit — 7 tools covering Bedrock + BedrockAgent.

## Tools provided (7)

| Tool | Description | Tier |
|---|---|---|
| `aws_ai_custom_model_inventory` | Inventories Bedrock custom fine-tuned models and their training status. Use... | free |
| `aws_ai_guardrail_audit` | Audits Bedrock Guardrail policies including topic filters, content filters,... | free |
| `aws_ai_knowledge_base_inventory` | Surveys Bedrock Knowledge Base resources including data sources and sync st... | free |
| `aws_ai_model_catalog` | Catalogs available Bedrock foundation models with modality, provider, and i... | free |
| `aws_ai_model_evaluation_results` | Lists Bedrock model evaluation jobs and their outcomes for a given time win... | free |
| `aws_ai_model_invocation_logging` | Retrieves Bedrock model invocation logging configuration for the account. U... | free |
| `aws_ai_provisioned_throughput_status` | Lists Bedrock provisioned model throughputs with name, model ARN, model uni... | free |

> Descriptions are truncated for readability. Consume `packages/aws-ai/dist/manifest.json` for the full schema (parameters, descriptions, required scopes).

## Install

Add to your MCP client configuration:

```json
{
  "mcpServers": {
    "hugr-aws-ai": {
      "url": "https://hugr-aws-ai.<cf-account>.workers.dev",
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
