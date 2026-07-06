# @hugr/aws-devops

AWS MCP toolkit — 18 tools covering AutoScaling + CodeBuild + CodePipeline + ECR + SSM + X-Ray.

## Tools provided (18)

| Tool | Description | Tier |
|---|---|---|
| `aws_devops_asg_launch_config_audit` | Lists Auto Scaling Groups with the associated launch template name and vers... | free |
| `aws_devops_autoscaling_capacity_review` | Reviews Auto Scaling Group current capacity against min, max, and desired c... | free |
| `aws_devops_build_environment_audit` | Audits CodeBuild project environment configurations including compute type,... | free |
| `aws_devops_build_failure_triage` | Retrieves failed CodeBuild build details including phase failures and log r... | free |
| `aws_devops_build_project_inventory` | Inventories CodeBuild projects with their source type, environment image, a... | free |
| `aws_devops_container_image_scan` | Reports ECR image vulnerability scan findings by severity for a given repos... | free |
| `aws_devops_deployment_readiness` | Reports the current state of a CodePipeline. Does not check CodeDeploy or Auto Scaling Group readiness. | free |
| `aws_devops_distributed_trace_analysis` | Lists X-Ray trace summaries with duration and fault/error flags. Does not compute latency outliers or per-segment error rates. | free |
| `aws_devops_ecr_lifecycle_audit` | Audits ECR repository lifecycle policies to verify image retention rules ar... | free |
| `aws_devops_ecr_repository_overview` | Lists ECR repositories with image count, scan-on-push setting, and encrypti... | free |
| `aws_devops_pipeline_execution_history` | Retrieves CodePipeline execution history with stage outcomes and artifact d... | free |
| `aws_devops_pipeline_health_dashboard` | Summarizes CodePipeline execution state across all pipelines in the account... | free |
| `aws_devops_pipeline_stage_analysis` | Reports the current stage/action status of a CodePipeline. Does not analyze execution history or bottlenecks (see tl_pipeline_execution_history). | free |
| `aws_devops_scaling_policy_analyzer` | Lists an Auto Scaling group's scaling policies (name/type/target). Does not retrieve their CloudWatch alarm triggers. | free |
| `aws_devops_ssm_fleet_compliance` | Reports Systems Manager patch compliance status across the managed instance... | free |
| `aws_devops_ssm_maintenance_windows` | Lists Systems Manager Maintenance Windows with their schedules and register... | free |
| `aws_devops_ssm_parameter_explorer` | Lists AWS Systems Manager Parameter Store parameters with their types, tier... | free |
| `aws_devops_xray_insight_summary` | Retrieves X-Ray insights summarizing anomalous fault or error rate increase... | free |

> Descriptions are truncated for readability. Consume `packages/aws-devops/dist/manifest.json` for the full schema (parameters, descriptions, required scopes).

## Install

Add to your MCP client configuration:

```json
{
  "mcpServers": {
    "hugr-aws-devops": {
      "url": "https://hugr-aws-devops.<cf-account>.workers.dev",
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
