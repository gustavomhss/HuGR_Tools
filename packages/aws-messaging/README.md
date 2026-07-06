# @hugr/aws-messaging

AWS MCP toolkit — 15 tools covering EventBridge + SFN + SNS + SQS.

## Tools provided (15)

| Tool | Description | Tier |
|---|---|---|
| `aws_messaging_cross_service_dead_letter` | Identifies dead-letter queue configurations across SQS and SNS for cross-se... | free |
| `aws_messaging_dlq_overflow_alert` | Identifies SQS dead-letter queues with accumulated messages indicating upst... | free |
| `aws_messaging_event_rule_coverage` | Lists EventBridge rules on a bus with their event patterns and target count... | free |
| `aws_messaging_eventbridge_bus_overview` | Lists EventBridge event buses and counts rules per bus (enabled vs total). ... | free |
| `aws_messaging_eventbridge_replay_status` | Checks EventBridge archive replay status and progress for a given replay jo... | free |
| `aws_messaging_message_delivery_health` | Reports visible, in-flight, and delayed message counts across all SQS queue... | free |
| `aws_messaging_queue_depth_monitor` | Reports SQS queue depth including visible, in-flight, and delayed message c... | free |
| `aws_messaging_sfn_execution_timeline` | Retrieves Step Functions execution event timeline for a specific execution.... | free |
| `aws_messaging_sfn_state_machine_inventory` | Lists Step Functions state machines with their type, status, and logging co... | free |
| `aws_messaging_sns_delivery_status` | Reports SNS delivery status logging configuration for a topic by delivery p... | free |
| `aws_messaging_sns_topic_inventory` | Lists SNS topics with their subscription count and access policy configurat... | free |
| `aws_messaging_sqs_consumer_health` | Returns message counts (visible, in-flight, delayed) and visibility timeout... | free |
| `aws_messaging_sqs_queue_inventory` | Inventories SQS queues with their type, visibility timeout, and message ret... | free |
| `aws_messaging_topic_subscription_audit` | Audits SNS topic subscriptions including protocol, endpoint, and confirmati... | free |
| `aws_messaging_workflow_execution_triage` | Lists failed Step Functions executions (name/status). Does not fetch execution event history or error details. | free |

> Descriptions are truncated for readability. Consume `packages/aws-messaging/dist/manifest.json` for the full schema (parameters, descriptions, required scopes).

## Install

Add to your MCP client configuration:

```json
{
  "mcpServers": {
    "hugr-aws-messaging": {
      "url": "https://hugr-aws-messaging.<cf-account>.workers.dev",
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
