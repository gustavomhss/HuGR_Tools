# @hugr/aws-networking

AWS MCP toolkit — 16 tools covering APIGateway + CloudFront + ELB + Route53.

## Tools provided (16)

| Tool | Description | Tier |
|---|---|---|
| `aws_networking_api_gateway_inventory` | Inventories REST and HTTP API Gateway APIs with their stage count and endpo... | free |
| `aws_networking_api_gateway_stage_drift` | Lists API Gateway stages (deployment id / last-updated). Does not diff stages against each other or expected settings. | free |
| `aws_networking_api_gateway_usage_analysis` | Lists API Gateway usage plans (rate/burst/quota). Does not retrieve actual API-key usage metrics. | free |
| `aws_networking_cdn_distribution_review` | Reviews CloudFront distribution configuration including origins, cache beha... | free |
| `aws_networking_cdn_invalidation_tracker` | Tracks CloudFront invalidation requests and their completion status. Use du... | free |
| `aws_networking_cdn_origin_shield_review` | Reports Origin Shield enabled/disabled status and region for each origin of... | free |
| `aws_networking_cross_service_endpoint_map` | Maps VPC service endpoint connections across multiple AWS services for a VP... | free |
| `aws_networking_dns_failover_readiness` | Assesses Route 53 DNS failover configuration including health check associa... | free |
| `aws_networking_dns_health_check_status` | Reports Route 53 health check status and failure thresholds. Use during ava... | free |
| `aws_networking_dns_zone_audit` | Audits Route 53 hosted zones for record count, DNSSEC status, and NS delega... | free |
| `aws_networking_elb_listener_rule_audit` | Audits ALB listener rules including priority, conditions, and target group ... | free |
| `aws_networking_elb_security_policy_audit` | Audits ELB HTTPS listener SSL/TLS security policies for deprecated cipher s... | free |
| `aws_networking_load_balancer_health` | Reports Application, Network, and Classic Load Balancer health including li... | free |
| `aws_networking_route53_record_drift` | Lists a hosted zone's Route 53 records and TTLs. Does not compare against an expected baseline (no drift diff). | free |
| `aws_networking_ssl_certificate_expiry` | Checks ACM and IAM certificate expiration dates across the account. Use for... | free |
| `aws_networking_target_group_drain` | Reports ALB target group draining status and in-flight request counts. Use ... | free |

> Descriptions are truncated for readability. Consume `packages/aws-networking/dist/manifest.json` for the full schema (parameters, descriptions, required scopes).

## Install

Add to your MCP client configuration:

```json
{
  "mcpServers": {
    "hugr-aws-networking": {
      "url": "https://hugr-aws-networking.<cf-account>.workers.dev",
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
