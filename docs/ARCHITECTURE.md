# Architecture — hugr-toolkits

This is the navigation hub. Read the documents below in the order that matches your goal.

---

## What this repo is

A monorepo of 37 MCP toolkit packages + 1 shared kernel, all on Cloudflare Workers. Each toolkit package exposes a set of `ToolModule` entries (name, description, Zod schema, handler) via a `manifest.ts`. The kernel handles everything else: HTTP, auth, rate limiting, JSON-RPC dispatch, error formatting.

**The numbers:** 630 tools, 8,538 tests passed / 1,928 credential-gated skips / 0 failed (v1.0.0 CI run 2026-06-20); 37 deployable workers + @hugr/kernel (+3 internal packages: shared, forge, ci).

---

## Start here: the architectural decision

**[ADR-001 — Modular monolith with shared kernel + per-provider modules](architecture/ADR-001-modular-monolith.md)**

The core decision: why modular monolith, why ports-and-adapters only at the identity and clock edges, why not event-driven or hexagonal-per-tool. Covers the key invariants (tools never touch `process.env`, auth, rate limit, or MCP boilerplate), naming conventions, and consequences. Read this before anything else if you are new to the repo.

---

## The kernel contract

**[KERNEL_SPEC.md](architecture/KERNEL_SPEC.md)**

The frozen API for `@hugr/kernel`. Covers:

- `@hugr/kernel/ports` — `IdentityProvider`, `Clock` (injected by the host)
- `@hugr/kernel/http` — `BaseHttpClient`, `withRetry`, `CircuitBreaker`, `HttpError`
- `@hugr/kernel/formatter` — `ToolExecutionError`, `handleError`, `sanitizeForError`, `formatCSV`, token-budget helpers
- `@hugr/kernel/tool` — `ToolModule`, `ToolContext`, `ToolResult`, `ToolError`
- `@hugr/kernel/mcp` — `createServer<TProvider>(config)` — the full JSON-RPC lifecycle
- Anti-spec: what the kernel must NOT do (no provider-specific code, no persistence, no rate-limit numbers)
- Anti-god-file invariants: no `tools/descriptions.ts`, no `schemas/index.ts`, no 500+ LOC handlers

This document is the source of truth for any new package or kernel extension. The implementation must match these signatures exactly.

---

## How packages were migrated

**[MIGRATION_PLAYBOOK.md](architecture/MIGRATION_PLAYBOOK.md)**

Step-by-step guide for migrating a self-contained Worker package to `@hugr/kernel`. Covers:

1. Mapping existing `src/` files to their fate (keep, replace, delete)
2. Adding `@hugr/kernel` dependency
3. Converting the provider client into an adapter (`extends BaseHttpClient`)
4. Building `manifest.ts` (the integration surface)
5. Replacing `server.ts` with `createServer(...)` from the kernel
6. Deleting obsolete files (`formatter/*`, `middleware/*`, `server-factory.ts`)
7. Running tests

Also contains the **ABORT-on-precondition rule** (mandatory reading for any agent or contributor making changes): if a precondition fails, stop and report — do not attempt to create or fix it yourself.

And the **superfile rules**: hard 500-LOC cap, no god-dicts (`descriptions.ts`, `schemas/index.ts`), vertical-slice split pattern for large handlers.

---

## Integration with the host

**[handoff/HOST_INTEGRATION.md](handoff/HOST_INTEGRATION.md)**

The integration contract between `hugr-toolkits` (TS/Cloudflare Workers) and the host (Python/FastMCP). Covers:

- The recommended integration strategy (B — HTTP federation bridge: Workers stay in place, the host grows a `mcp_tools/http_proxy.py` adapter that reads `manifest.json` and proxies calls)
- The `manifest.json` schema per bundle
- The `hugrAuthIdentity` identity provider (swap from `inlineJwtIdentity` — one line per `server.ts`)
- Nine open design decisions for the the host team (strategy, bearer forwarding, bundle layout, tool naming, scope model, versioning, observability, secrets, CI)
- Per-bundle inventory: all 37 packages, tool counts, test counts, validation tier
- The wire protocol (JSON-RPC 2.0 `tools/call` request/response shapes)

Read this before starting any integration or deployment work.

---

## Delivery roadmap

**[GOLIVE_ROADMAP.md](GOLIVE_ROADMAP.md)**

The master contract for Phase 1 (10 parallel WPs). Covers:

- WP catalog (which agent owns which files — strictly disjoint)
- Quality standards: code quality, test discipline, documentation, git hygiene, reporting
- Individual WP contracts: goal, files touched, contract, DoD checklist
- Phase 2/3/cutover sequencing
- Post-release backlog (mutation testing only)

Each executor agent reads their WP section + section 2 (quality standards). The techlead reads the whole document.

---

## Other docs

| Path | Contents |
|---|---|
| `docs/operations/` | RUNBOOK, INCIDENT_RESPONSE, SLA, ESCALATION |
| `docs/specs/` | Provider-specific spec notes (owned by individual packages) |
| `docs/forge/` | forge code-gen pipeline documentation (internal tooling) |
| `docs/flow/` | Forge output flow documentation |

---

## Repository layout at a glance

```
packages/
  kernel/          @hugr/kernel — shared infra
  cloudflare/      84 tools — CF v4 REST
  stripe/          50 tools — Stripe v1 REST
  vercel/          40 tools — Vercel REST
  sentry/          27 tools — Sentry v0 REST
  pagerduty/       34 tools — PD v2 REST
  supabase/        35 tools — Supabase Mgmt + GoTrue Admin
  aws-ai/          7 tools  — Bedrock + BedrockAgent
  aws-audit/       13 tools — CloudTrail + Config
  aws-backup/      6 tools  — Backup + FSx + Glacier
  aws-batch/       6 tools  — Batch
  aws-cache/       6 tools  — ElastiCache + Redshift
  aws-cicd-ext/    6 tools  — CodeArtifact + CodeCommit + CodeDeploy + Proton
  aws-cloudwatch/  14 tools — CloudWatch + CloudWatchLogs
  aws-containers/  9 tools  — ECS + EKS
  aws-cost/        11 tools — CostExplorer + Organizations
  aws-data/        10 tools — Athena + EMR + Glue
  aws-devops/      18 tools — AutoScaling + CodeBuild + CodePipeline + ECR + SSM + X-Ray
  aws-dynamodb/    13 tools — DynamoDB
  aws-ec2/         17 tools — EC2
  aws-iam/         11 tools — IAM
  aws-lambda/      15 tools — Lambda
  aws-management/  8 tools  — CloudFormation + ServiceCatalog + Support
  aws-messaging/   15 tools — EventBridge + SFN + SNS + SQS
  aws-ml/          6 tools  — SageMaker
  aws-network-ext/ 5 tools  — DirectConnect + GlobalAccelerator + EC2
  aws-networking/  16 tools — APIGateway + CloudFront + ELB + Route53
  aws-rds/         12 tools — RDS
  aws-s3/          16 tools — S3
  aws-security/    19 tools — GuardDuty + Inspector + KMS + SecretsManager + SecurityHub + WAFv2
  aws-security-ext/8 tools  — Detective + FMS + Macie2 + SSO Admin
  aws-storage/     7 tools  — EFS
  aws-streaming/   8 tools  — Kafka + Kinesis + MQ
  apm/             17 tools — Datadog APM
  core/            15 tools — Datadog core
  dashboards/      12 tools — Datadog dashboards
  logs/            18 tools — Datadog logs
  monitors/        16 tools — Datadog monitors
  shared/          @hugr-datadog/shared (Datadog family internal)
  forge/           OpenAPI->MCP code-gen pipeline
  ci/              CI helpers
```
