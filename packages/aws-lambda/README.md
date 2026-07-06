# @hugr/aws-lambda

AWS MCP toolkit — 15 tools covering Lambda.

## Tools provided (15)

| Tool | Description | Tier |
|---|---|---|
| `aws_lambda_account_limits_check` | Reports Lambda account-level concurrency limits and current usage per regio... | free |
| `aws_lambda_alias_traffic_analyzer` | Reports Lambda alias routing configurations including weighted traffic spli... | free |
| `aws_lambda_async_invocation_config` | Retrieves Lambda asynchronous invocation configuration including DLQ settin... | free |
| `aws_lambda_code_signing_compliance` | Verifies Lambda function code signing configuration and policy enforcement ... | free |
| `aws_lambda_cold_start_diagnosis` | Analyzes Lambda function configuration factors contributing to cold start l... | free |
| `aws_lambda_concurrency_capacity_planner` | Analyzes Lambda function concurrency allocation versus account-level reserv... | free |
| `aws_lambda_event_source_triage` | Lists Lambda event source mappings with source type, function, state, batch... | free |
| `aws_lambda_function_config_inspector` | Retrieves Lambda function configuration including environment variables, la... | free |
| `aws_lambda_function_health_snapshot` | Snapshots Lambda function configuration, runtime, concurrency, and event-source state. Use during operational reviews and incident triage to assess function health across the account. Reflects configuration/concurrency/event-source state; does not include CloudWatch error-rate metrics. | free |
| `aws_lambda_function_list_overview` | Lists Lambda functions with their runtime, memory, timeout, and last modifi... | free |
| `aws_lambda_function_policy_analyzer` | Retrieves Lambda function resource-based policy and analyzes its principal ... | free |
| `aws_lambda_function_url_exposure` | Identifies Lambda functions with function URLs enabled and their auth type ... | free |
| `aws_lambda_layer_dependency_audit` | Audits Lambda layer version dependencies across functions to identify outda... | free |
| `aws_lambda_layer_version_inventory` | Lists Lambda layer versions with their compatible runtimes and license info... | free |
| `aws_lambda_security_posture` | Checks Lambda code signing, function-URL auth, and deprecated runtimes. Does not inspect the execution role/IAM permissions or VPC placement. | free |

> Descriptions are truncated for readability. Consume `packages/aws-lambda/dist/manifest.json` for the full schema (parameters, descriptions, required scopes).

## Install

Add to your MCP client configuration:

```json
{
  "mcpServers": {
    "hugr-aws-lambda": {
      "url": "https://hugr-aws-lambda.<cf-account>.workers.dev",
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
