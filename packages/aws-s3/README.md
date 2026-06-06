# @hugr/aws-s3

AWS MCP toolkit — 16 tools covering S3.

## Tools provided (16)

| Tool | Description | Tier |
|---|---|---|
| `aws_s3_bucket_acl` | Retrieves S3 bucket ACL grants and identifies public or cross-account acces... | free |
| `aws_s3_bucket_cors` | Retrieves S3 bucket CORS configuration. Use during security reviews to iden... | free |
| `aws_s3_bucket_encryption` | Checks S3 bucket default encryption configuration including SSE algorithm a... | free |
| `aws_s3_bucket_lifecycle` | Retrieves S3 bucket lifecycle rules including transition and expiration con... | free |
| `aws_s3_bucket_location` | Retrieves the AWS region hosting a given S3 bucket. Use during data residen... | free |
| `aws_s3_bucket_logging` | Checks S3 bucket server access logging configuration and target bucket. Use... | free |
| `aws_s3_bucket_notification` | Retrieves S3 bucket event notification configuration for Lambda, SQS, and S... | free |
| `aws_s3_bucket_policy` | Retrieves the S3 bucket policy JSON for analysis. Use during security revie... | free |
| `aws_s3_bucket_replication` | Retrieves S3 bucket cross-region replication configuration and destination ... | free |
| `aws_s3_bucket_security_audit` | Audits S3 bucket security posture including public access block, encryption... | free |
| `aws_s3_bucket_tagging` | Retrieves S3 bucket tag set for cost allocation and governance verification... | free |
| `aws_s3_bucket_versioning` | Checks S3 bucket versioning status and MFA delete configuration. Use for da... | free |
| `aws_s3_bucket_website` | Retrieves S3 bucket static website hosting configuration including index an... | free |
| `aws_s3_list_buckets` | Lists all S3 buckets in the account with their creation date. Use during in... | free |
| `aws_s3_list_objects` | Lists objects in an S3 bucket prefix with their size, storage class, and la... | free |
| `aws_s3_public_access_block` | Checks S3 bucket public access block settings at bucket and account level. ... | free |

> Descriptions are truncated for readability. Consume `packages/aws-s3/dist/manifest.json` for the full schema (parameters, descriptions, required scopes).

## Install

Add to your MCP client configuration:

```json
{
  "mcpServers": {
    "hugr-aws-s3": {
      "url": "https://hugr-aws-s3.<cf-account>.workers.dev",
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
