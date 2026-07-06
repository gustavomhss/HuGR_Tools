# @hugr/aws-security-ext

AWS MCP toolkit — 8 tools covering Detective + FMS + Macie2 + SSO Admin.

## Tools provided (8)

| Tool | Description | Tier |
|---|---|---|
| `aws_security_ext_detective_finding_groups` | Retrieves Amazon Detective finding groups and their member resource profile... | free |
| `aws_security_ext_detective_graph_investigation` | Lists Amazon Detective behavior graphs and their enrolled member accounts. Does not investigate an entity, trace lateral movement, or compute blast radius. | free |
| `aws_security_ext_firewall_manager_policy_audit` | Audits AWS Firewall Manager policies for compliance coverage across account... | free |
| `aws_security_ext_macie_bucket_inventory` | Lists Amazon Macie-monitored S3 buckets and their sensitivity classificatio... | free |
| `aws_security_ext_macie_finding_summary` | Summarizes Amazon Macie findings by severity and finding type across monito... | free |
| `aws_security_ext_macie_sensitive_data_scan` | Lists Amazon Macie classification jobs (name/status/type/created). Does not return sensitive-data discovery results or per-bucket PII. | free |
| `aws_security_ext_sso_account_assignment_review` | Reviews AWS SSO account assignments mapping permission sets to users and gr... | free |
| `aws_security_ext_sso_permission_set_audit` | Lists IAM Identity Center permission sets with name, ARN, session duration,... | free |

> Descriptions are truncated for readability. Consume `packages/aws-security-ext/dist/manifest.json` for the full schema (parameters, descriptions, required scopes).

## Install

Add to your MCP client configuration:

```json
{
  "mcpServers": {
    "hugr-aws-security-ext": {
      "url": "https://hugr-aws-security-ext.<cf-account>.workers.dev",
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
