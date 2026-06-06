# @hugr/aws-cicd-ext

AWS MCP toolkit — 6 tools covering CodeArtifact + CodeCommit + CodeDeploy + Proton.

## Tools provided (6)

| Tool | Description | Tier |
|---|---|---|
| `aws_cicd_ext_artifact_domain_audit` | Audits CodeArtifact domains including repository counts, encryption key, an... | free |
| `aws_cicd_ext_deployment_group_audit` | Audits CodeDeploy deployment groups including deployment configuration, rol... | free |
| `aws_cicd_ext_deployment_health` | Retrieves CodeDeploy deployment status and instance-level outcomes for a sp... | free |
| `aws_cicd_ext_proton_environment_status` | Retrieves AWS Proton environment status and provisioning details for infras... | free |
| `aws_cicd_ext_proton_service_inventory` | Lists AWS Proton services with their pipeline and instance deployment statu... | free |
| `aws_cicd_ext_repository_inventory` | Lists CodeArtifact repositories with their package formats and upstream sou... | free |

> Descriptions are truncated for readability. Consume `packages/aws-cicd-ext/dist/manifest.json` for the full schema (parameters, descriptions, required scopes).

## Install

Add to your MCP client configuration:

```json
{
  "mcpServers": {
    "hugr-aws-cicd-ext": {
      "url": "https://hugr-aws-cicd-ext.<cf-account>.workers.dev",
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
