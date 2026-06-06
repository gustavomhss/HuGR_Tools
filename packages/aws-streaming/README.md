# @hugr/aws-streaming

AWS MCP toolkit — 8 tools covering Kafka + Kinesis + MQ.

## Tools provided (8)

| Tool | Description | Tier |
|---|---|---|
| `aws_streaming_kinesis_consumer_status` | Lists Kinesis Data Stream registered consumers and their enhanced fan-out s... | free |
| `aws_streaming_kinesis_shard_utilization` | Analyzes Kinesis Data Stream shard-level throughput utilization. Use during... | free |
| `aws_streaming_kinesis_stream_health` | Reports Kinesis Data Stream shard count, retention period, and enhanced mon... | free |
| `aws_streaming_mq_broker_health` | Reports Amazon MQ broker status, instance type, and pending maintenance sta... | free |
| `aws_streaming_mq_queue_depth` | Reports Amazon MQ queue depth and consumer connection counts for active bro... | free |
| `aws_streaming_msk_broker_status` | Checks Amazon MSK broker node health and availability zone distribution. Us... | free |
| `aws_streaming_msk_cluster_health` | Reports Amazon MSK cluster state, broker count, and Kafka version. Use duri... | free |
| `aws_streaming_msk_topic_config` | Retrieves Amazon MSK cluster topic configuration and replication factor set... | free |

> Descriptions are truncated for readability. Consume `packages/aws-streaming/dist/manifest.json` for the full schema (parameters, descriptions, required scopes).

## Install

Add to your MCP client configuration:

```json
{
  "mcpServers": {
    "hugr-aws-streaming": {
      "url": "https://hugr-aws-streaming.<cf-account>.workers.dev",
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
