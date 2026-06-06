# hugr-toolkits

**630 tools. 5,978 tests. 38 packages. 0 fails.**

A production-ready monorepo of MCP toolkits for Cloudflare Workers, built on a shared `@hugr/kernel`. Each toolkit is an independent JSON-RPC 2.0 server that plugs into any MCP host — including the host via HTTP federation (Strategy B, see [`docs/handoff/HOST_INTEGRATION.md`](docs/handoff/HOST_INTEGRATION.md)).

[![MIT License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![CI](https://github.com/humangr/hugr-toolkits/actions/workflows/ci.yml/badge.svg)](https://github.com/humangr/hugr-toolkits/actions/workflows/ci.yml)

---

## What is this?

`hugr-toolkits` is a modular monolith of MCP tool servers. Thirty-seven provider packages (Cloudflare, Stripe, Vercel, Sentry, PagerDuty, Supabase, 26 AWS surface packages, and the Datadog family) share a single kernel (`@hugr/kernel`) that handles HTTP, auth, rate limiting, error formatting, and JSON-RPC dispatch. Each toolkit deploys as a standalone Cloudflare Worker and is versionable independently.

The architecture is documented in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

---

## Quick start

```bash
# 1. Clone
git clone https://github.com/humangr/hugr-toolkits.git
cd hugr-toolkits

# 2. Install (pnpm workspace)
pnpm install

# 3. Run all tests
pnpm -r test

# 4. Typecheck
pnpm -r typecheck

# 5. Run one package in dev mode (example: cloudflare)
pnpm -F @hugr/cloudflare dev
```

Requirements: Node >= 20, pnpm >= 9, wrangler >= 4.

---

## Project structure

```
hugr-toolkits/
├── packages/
│   ├── kernel/              # @hugr/kernel — shared infra (ports, http, formatter, mcp, tool, identity)
│   ├── cloudflare/          # 84 tools
│   ├── stripe/              # 50 tools
│   ├── vercel/              # 40 tools
│   ├── sentry/              # 27 tools
│   ├── pagerduty/           # 34 tools
│   ├── supabase/            # 35 tools
│   ├── aws-* (26 packages)  # 295 tools across the AWS surface
│   ├── apm, logs, monitors, dashboards, core  # 5 Datadog packages, 78 tools
│   ├── shared/              # @hugr-datadog/shared (Datadog family internal)
│   ├── forge/               # OpenAPI->MCP code-gen pipeline (internal)
│   └── ci/                  # CI helpers
├── docs/
│   ├── ARCHITECTURE.md      # Start here — navigation hub
│   ├── architecture/        # ADR-001, KERNEL_SPEC, MIGRATION_PLAYBOOK
│   ├── handoff/             # HOST_INTEGRATION — integration contract with the host
│   ├── operations/          # RUNBOOK, INCIDENT_RESPONSE, SLA, ESCALATION
│   └── GOLIVE_ROADMAP.md    # Master delivery contract
├── scripts/                 # Build, smoke, load-test, secrets management
├── package.json             # Root workspace (name: "hugr-toolkits")
└── pnpm-workspace.yaml
```

For architecture detail see [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

---

## Per-package index

Each package has its own `README.md` with its full tool table, BYOK credential headers, and install snippet.

| Package | Tools | Description |
|---|---:|---|
| [kernel](packages/kernel/README.md) | — | Shared infrastructure: ports, http, formatter, mcp, tool, identity |
| [cloudflare](packages/cloudflare/README.md) | 84 | Cloudflare platform — zones, DNS, WAF, Workers, R2, analytics |
| [stripe](packages/stripe/README.md) | 50 | Stripe payments, subscriptions, billing, disputes, payouts |
| [vercel](packages/vercel/README.md) | 40 | Vercel deployments, domains, projects, logs, analytics |
| [sentry](packages/sentry/README.md) | 27 | Sentry error tracking, issues, releases, performance |
| [pagerduty](packages/pagerduty/README.md) | 34 | PagerDuty incidents, alerts, schedules, escalations |
| [supabase](packages/supabase/README.md) | 35 | Supabase projects, databases, auth (GoTrue), edge functions |
| [aws-ai](packages/aws-ai/README.md) | 7 | Bedrock + BedrockAgent |
| [aws-audit](packages/aws-audit/README.md) | 13 | CloudTrail + Config |
| [aws-backup](packages/aws-backup/README.md) | 6 | Backup + FSx + Glacier |
| [aws-batch](packages/aws-batch/README.md) | 6 | AWS Batch |
| [aws-cache](packages/aws-cache/README.md) | 6 | ElastiCache + Redshift |
| [aws-cicd-ext](packages/aws-cicd-ext/README.md) | 6 | CodeArtifact + CodeCommit + CodeDeploy + Proton |
| [aws-cloudwatch](packages/aws-cloudwatch/README.md) | 14 | CloudWatch + CloudWatchLogs |
| [aws-containers](packages/aws-containers/README.md) | 9 | ECS + EKS |
| [aws-cost](packages/aws-cost/README.md) | 11 | CostExplorer + Organizations |
| [aws-data](packages/aws-data/README.md) | 10 | Athena + EMR + Glue |
| [aws-devops](packages/aws-devops/README.md) | 18 | AutoScaling + CodeBuild + CodePipeline + ECR + SSM + X-Ray |
| [aws-dynamodb](packages/aws-dynamodb/README.md) | 13 | DynamoDB |
| [aws-ec2](packages/aws-ec2/README.md) | 17 | EC2 |
| [aws-iam](packages/aws-iam/README.md) | 11 | IAM |
| [aws-lambda](packages/aws-lambda/README.md) | 15 | Lambda |
| [aws-management](packages/aws-management/README.md) | 8 | CloudFormation + ServiceCatalog + Support |
| [aws-messaging](packages/aws-messaging/README.md) | 15 | EventBridge + SFN + SNS + SQS |
| [aws-ml](packages/aws-ml/README.md) | 6 | SageMaker |
| [aws-network-ext](packages/aws-network-ext/README.md) | 5 | DirectConnect + GlobalAccelerator + EC2 |
| [aws-networking](packages/aws-networking/README.md) | 16 | APIGateway + CloudFront + ELB + Route53 |
| [aws-rds](packages/aws-rds/README.md) | 12 | RDS |
| [aws-s3](packages/aws-s3/README.md) | 16 | S3 |
| [aws-security](packages/aws-security/README.md) | 19 | GuardDuty + Inspector + KMS + SecretsManager + SecurityHub + WAFv2 |
| [aws-security-ext](packages/aws-security-ext/README.md) | 8 | Detective + FMS + Macie2 + SSO Admin |
| [aws-storage](packages/aws-storage/README.md) | 7 | EFS |
| [aws-streaming](packages/aws-streaming/README.md) | 8 | Kafka + Kinesis + MQ |
| [apm](packages/apm/README.md) | 17 | Datadog APM |
| [core](packages/core/README.md) | 15 | Datadog core metrics and infrastructure |
| [dashboards](packages/dashboards/README.md) | 12 | Datadog dashboards |
| [logs](packages/logs/README.md) | 18 | Datadog logs |
| [monitors](packages/monitors/README.md) | 16 | Datadog monitors and alerts |

---

## Reference

| Document | Purpose |
|---|---|
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | High-level navigation hub — start here |
| [`docs/architecture/ADR-001-modular-monolith.md`](docs/architecture/ADR-001-modular-monolith.md) | Why modular monolith + shared kernel |
| [`docs/architecture/KERNEL_SPEC.md`](docs/architecture/KERNEL_SPEC.md) | Kernel API contracts (frozen) |
| [`docs/architecture/MIGRATION_PLAYBOOK.md`](docs/architecture/MIGRATION_PLAYBOOK.md) | How packages were migrated to `@hugr/kernel` |
| [`docs/handoff/HOST_INTEGRATION.md`](docs/handoff/HOST_INTEGRATION.md) | Integration contract with the host |
| [`docs/GOLIVE_ROADMAP.md`](docs/GOLIVE_ROADMAP.md) | Master delivery contract for Phase 1 |
| [`CONTRIBUTING.md`](CONTRIBUTING.md) | Branching, commit format, ABORT rules, DoD |
| [`CHANGELOG.md`](CHANGELOG.md) | Version history |

---

## License

[MIT](LICENSE) — Copyright 2026 Gustavo Schneiter / HuGR
