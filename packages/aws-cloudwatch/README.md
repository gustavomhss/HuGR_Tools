# @hugr/aws-cloudwatch

AWS MCP toolkit — 14 tools covering CloudWatch + CloudWatchLogs.

## Tools provided (14)

| Tool | Description | Tier |
|---|---|---|
| `aws_cloudwatch_alarm_triage` | Diagnoses CloudWatch alarms in ALARM state with recent history and metric c... | free |
| `aws_cloudwatch_describe_alarms` | Lists CloudWatch alarms with their state, threshold, and evaluation configu... | free |
| `aws_cloudwatch_describe_log_groups` | Lists CloudWatch Logs log groups with retention, size, and metric filter co... | free |
| `aws_cloudwatch_describe_log_streams` | Lists CloudWatch Logs streams within a log group sorted by last event time.... | free |
| `aws_cloudwatch_filter_log_events` | Searches CloudWatch Logs events matching a filter pattern within a log grou... | free |
| `aws_cloudwatch_get_dashboard` | Retrieves a CloudWatch dashboard definition by name. Use during observabili... | free |
| `aws_cloudwatch_get_log_events` | Fetches log events from a specific CloudWatch Logs stream in time order. Us... | free |
| `aws_cloudwatch_get_metric_data` | Fetches multiple CloudWatch metric time series in a single request using me... | free |
| `aws_cloudwatch_get_metric_statistics` | Retrieves CloudWatch metric statistics for a specific metric over a time ra... | free |
| `aws_cloudwatch_get_query_results` | Executes a CloudWatch Logs Insights query and returns structured results. U... | free |
| `aws_cloudwatch_list_dashboards` | Lists all CloudWatch dashboards in the account with their names and last mo... | free |
| `aws_cloudwatch_list_metrics` | Lists CloudWatch metrics available for a given namespace or resource. Use d... | free |
| `aws_cloudwatch_log_error_investigation` | Scans CloudWatch Logs for error patterns and classifies them by severity an... | free |
| `aws_cloudwatch_metric_anomaly_check` | Detects statistical anomalies in a CloudWatch metric using baseline compari... | free |

> Descriptions are truncated for readability. Consume `packages/aws-cloudwatch/dist/manifest.json` for the full schema (parameters, descriptions, required scopes).

## Install

Add to your MCP client configuration:

```json
{
  "mcpServers": {
    "hugr-aws-cloudwatch": {
      "url": "https://hugr-aws-cloudwatch.<cf-account>.workers.dev",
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
