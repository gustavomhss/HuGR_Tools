# @hugr/aws-iam

AWS MCP toolkit — 11 tools covering IAM.

## Tools provided (11)

| Tool | Description | Tier |
|---|---|---|
| `aws_iam_access_key_rotation_check` | Checks IAM user access key ages and identifies keys exceeding the rotation ... | free |
| `aws_iam_account_summary` | Retrieves IAM account summary statistics including user, group, role, and p... | free |
| `aws_iam_group_list` | Lists IAM groups with their attached policy counts and member counts. Use d... | free |
| `aws_iam_policy_list` | Lists IAM customer-managed policies with their attachment counts and versio... | free |
| `aws_iam_policy_overprivilege_scan` | Scans IAM policies for overly broad permissions including wildcards and sen... | free |
| `aws_iam_role_detail` | Retrieves detailed IAM role configuration including trust policy, attached ... | free |
| `aws_iam_role_list` | Lists IAM roles with their creation date and attached policy count. Use dur... | free |
| `aws_iam_role_permission_blast_radius` | Analyzes an IAM role's attached policies to estimate the permission blast r... | free |
| `aws_iam_user_detail` | Retrieves detailed IAM user information including group memberships, attach... | free |
| `aws_iam_user_list` | Lists IAM users with their creation date, password age, and MFA status. Use... | free |
| `aws_iam_user_risk_audit` | Audits IAM users for security risk indicators including console access, MFA... | free |

> Descriptions are truncated for readability. Consume `packages/aws-iam/dist/manifest.json` for the full schema (parameters, descriptions, required scopes).

## Install

Add to your MCP client configuration:

```json
{
  "mcpServers": {
    "hugr-aws-iam": {
      "url": "https://hugr-aws-iam.<cf-account>.workers.dev",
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
