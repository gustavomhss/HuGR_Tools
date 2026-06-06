# @hugr/aws-containers

AWS MCP toolkit — 9 tools covering ECS + EKS.

## Tools provided (9)

| Tool | Description | Tier |
|---|---|---|
| `aws_containers_ecs_capacity_audit` | Audits ECS cluster container instance capacity including CPU, memory, and r... | free |
| `aws_containers_ecs_cluster_overview` | Surveys ECS clusters with service counts, task counts, and registered conta... | free |
| `aws_containers_ecs_service_health` | Reports ECS service deployment status, running vs desired task counts, and ... | free |
| `aws_containers_ecs_task_definition_inventory` | Inventories ECS task definition families and their latest active revisions.... | free |
| `aws_containers_ecs_task_failure_triage` | Retrieves stopped ECS tasks with stop codes and container exit reasons. Use... | free |
| `aws_containers_eks_addon_inventory` | Lists EKS managed add-ons for a cluster with version, status, and configura... | free |
| `aws_containers_eks_cluster_status` | Describes an EKS cluster's version, endpoint access, OIDC configuration, an... | free |
| `aws_containers_eks_fargate_profiles` | Lists EKS Fargate profiles with their selectors and pod execution role. Use... | free |
| `aws_containers_eks_nodegroup_health` | Checks EKS managed node group status, instance types, scaling config, and h... | free |

> Descriptions are truncated for readability. Consume `packages/aws-containers/dist/manifest.json` for the full schema (parameters, descriptions, required scopes).

## Install

Add to your MCP client configuration:

```json
{
  "mcpServers": {
    "hugr-aws-containers": {
      "url": "https://hugr-aws-containers.<cf-account>.workers.dev",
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
