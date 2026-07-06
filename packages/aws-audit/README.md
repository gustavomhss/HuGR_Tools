# @hugr/aws-audit

AWS MCP toolkit — 13 tools covering CloudTrail + Config.

## Tools provided (13)

| Tool | Description | Tier |
|---|---|---|
| `aws_audit_compliance_dashboard` | Summarizes AWS Config rule compliance status across all rules in the accoun... | free |
| `aws_audit_config_drift_detector` | Lists AWS Config non-compliant resources. Does not compare current state against a baseline; it reports non-compliance, not state drift. | free |
| `aws_audit_config_recorder_status` | Checks AWS Config recorder status and whether continuous resource recording... | free |
| `aws_audit_config_rule_detail` | Retrieves detailed configuration and scope for a specific AWS Config rule. ... | free |
| `aws_audit_config_rule_remediation` | Describes the remediation configuration for a specific AWS Config rule. Use... | free |
| `aws_audit_discovered_resources` | Counts AWS Config-discovered resources by type across the account. Use duri... | free |
| `aws_audit_non_compliant_resources` | Lists AWS Config resources marked NON_COMPLIANT, returning resource ID, typ... | free |
| `aws_audit_remediation_status` | Tracks AWS Config automated remediation execution status for a given rule. ... | free |
| `aws_audit_resource_compliance_lookup` | Retrieves AWS Config compliance evaluation results for a specific resource.... | free |
| `aws_audit_security_event_investigation` | Searches CloudTrail event history for a specific principal, resource, or ev... | free |
| `aws_audit_trail_event_selectors` | Inspects CloudTrail event selectors for a given trail to verify management ... | free |
| `aws_audit_trail_health` | Checks CloudTrail trail status including logging state, last delivery time,... | free |
| `aws_audit_trail_list_overview` | Lists all CloudTrail trails with their regions, S3 bucket targets, and log ... | free |

> Descriptions are truncated for readability. Consume `packages/aws-audit/dist/manifest.json` for the full schema (parameters, descriptions, required scopes).

## Install

Add to your MCP client configuration:

```json
{
  "mcpServers": {
    "hugr-aws-audit": {
      "url": "https://hugr-aws-audit.<cf-account>.workers.dev",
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
