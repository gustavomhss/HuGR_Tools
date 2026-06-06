# @hugr/aws-security

AWS MCP toolkit — 19 tools covering GuardDuty + Inspector + KMS + SecretsManager + SecurityHub + WAFv2.

## Tools provided (19)

| Tool | Description | Tier |
|---|---|---|
| `aws_security_encryption_key_audit` | Audits KMS key usage across AWS services to verify encryption coverage. Use... | free |
| `aws_security_findings_unified` | Aggregates security findings from GuardDuty, Security Hub, and Inspector in... | free |
| `aws_security_guardduty_detector_status` | Audits GuardDuty detector configuration and feature status per region. Use ... | free |
| `aws_security_guardduty_finding_details` | Lists GuardDuty findings for a detector filtered by minimum severity, retur... | free |
| `aws_security_inspector_coverage_report` | Reports Amazon Inspector coverage across EC2 instances and ECR repositories... | free |
| `aws_security_inspector_finding_details` | Retrieves Amazon Inspector vulnerability findings with CVE details and affe... | free |
| `aws_security_kms_key_inventory` | Lists KMS customer-managed keys with their status, key policy, and rotation... | free |
| `aws_security_kms_key_policy_analyzer` | Analyzes KMS key resource policies to identify overly permissive grants or ... | free |
| `aws_security_posture_score` | Scores AWS security posture by checking whether GuardDuty, Security Hub sta... | free |
| `aws_security_secrets_inventory` | Inventories Secrets Manager secrets with their rotation configuration and l... | free |
| `aws_security_secrets_policy_analyzer` | Analyzes Secrets Manager secret resource policies for cross-account or over... | free |
| `aws_security_secrets_rotation_compliance` | Verifies Secrets Manager secret rotation compliance by checking rotation en... | free |
| `aws_security_securityhub_insight_explorer` | Lists Security Hub insight definitions with name, group-by attribute, and f... | free |
| `aws_security_securityhub_standards_compliance` | Reports Security Hub standards compliance scores and failing control counts... | free |
| `aws_security_threat_detection_dashboard` | Summarizes active threats detected by GuardDuty across severity levels and ... | free |
| `aws_security_vulnerability_triage` | Triages Amazon Inspector vulnerability findings by severity and exploitabil... | free |
| `aws_security_waf_acl_inventory` | Lists WAF Web ACLs by name, ID, and description for a given scope (REGIONAL... | free |
| `aws_security_waf_ip_set_inspector` | Lists WAF IP sets by name, ID, and description for a given scope (REGIONAL ... | free |
| `aws_security_waf_rule_effectiveness` | Analyzes WAF rule group match rates and blocked request counts. Use during ... | free |

> Descriptions are truncated for readability. Consume `packages/aws-security/dist/manifest.json` for the full schema (parameters, descriptions, required scopes).

## Install

Add to your MCP client configuration:

```json
{
  "mcpServers": {
    "hugr-aws-security": {
      "url": "https://hugr-aws-security.<cf-account>.workers.dev",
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
