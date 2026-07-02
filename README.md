# HuGR_Tools

**630 tools · 37 deployable workers · one frozen kernel · 8,538 tests passing · 1,928 credential-gated integration tests skipped in CI · 0 failing.**

A monorepo of MCP toolkits for Cloudflare Workers, built on a shared `@hugr/kernel`. Each toolkit is an independent JSON-RPC 2.0 server that plugs into any MCP host — including the host via HTTP federation ([`docs/handoff/HOST_INTEGRATION.md`](docs/handoff/HOST_INTEGRATION.md)).

[![MIT License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![CI](https://github.com/HumanGuardrail/HuGR_Tools/actions/workflows/ci.yml/badge.svg)](https://github.com/HumanGuardrail/HuGR_Tools/actions/workflows/ci.yml)

---

## What is this?

A modular monolith of MCP tool servers. Provider packages share a single kernel (`@hugr/kernel`) that handles HTTP, auth, rate limiting, the error taxonomy, and JSON-RPC dispatch — written once, frozen. Each toolkit deploys as a standalone Cloudflare Worker and versions independently.

The workspace holds 40 packages:

- **37 deployable Cloudflare Workers** — 630 tools total:
  - 6 SaaS providers: cloudflare (84), stripe (50), vercel (40), sentry (27), pagerduty (34), supabase (35)
  - 26 AWS surface packages: 282 tools across the AWS API
  - 5 Datadog packages: apm, core, dashboards, logs, monitors — 78 tools
- **`@hugr/kernel`** — the shared contract every worker builds on
- **2 internal packages** — `shared` (Datadog family internals) and `forge` (OpenAPI→MCP codegen; generated the AWS surface) — plus a `ci/` helper directory

Architecture: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

---

## Flagship tools

Most of the 630 are focused single-purpose tools; these are the composite ones — one call orchestrating several provider APIs into a triage verdict, not a wrapped endpoint. Each links to its handler; every one has a dedicated test suite next to it.

| Tool | What one call does |
|---|---|
| [`root_cause`](packages/core/src/tools/rootCause.ts) (datadog) | Correlates events, metrics, spans, logs, monitors, SLOs and incidents in parallel around a timestamp; temporal root-cause analysis with graceful degradation per source |
| [`tl_deployment_failure_triage`](packages/vercel/src/tools/tl_deployment_failure_triage/handler.ts) (vercel) | Deployment → detail → checks → aliases; root-causes a failed build with routing context. Proven against a real ERROR deployment in the [live smoke pilot](docs/SMOKE_PILOT.md) |
| [`tl_quarterly_tax_reconciliation`](packages/stripe/src/tools/tl_quarterly_tax_reconciliation/handler.ts) (stripe) | Five parallel fetches (registrations, rates, invoices, customers, FX); multi-currency VAT reconciliation by jurisdiction with degraded-data handling |
| [`tl_deployment_rca`](packages/pagerduty/src/tools/tl_deployment_rca/handler.ts) (pagerduty) | Joins an incident with change events and metrics; temporal-proximity scoring emits PROBABLE_CAUSE / POSSIBLE_CAUSE verdicts against an MTTR baseline |
| [`tl_tpa_setup_verification`](packages/supabase/src/tools/tl_tpa_setup_verification/handler.ts) (supabase) | Crosses two services (Management API + GoTrue Admin) to detect auth-config drift across third-party providers, with audit-log corroboration |
| [`tl_alarm_triage`](packages/aws-cloudwatch/src/tools/tl_alarm_triage/handler.ts) (aws-cloudwatch) | Fans out over the top firing alarms — metric data + state-transition history per alarm — and ranks them by severity ratio to threshold |
| [`tl_bucket_security_audit`](packages/aws-s3/src/tools/tl_bucket_security_audit/handler.ts) (aws-s3) | Policy + ACL + public-access block + encryption in parallel; parses the bucket policy for wildcard principals and classifies findings CRITICAL→INFO |
| [`trace_map`](packages/apm/src/tools/traceMap.ts) (datadog apm) | Rebuilds the span tree of a trace and computes its critical path — service-chain dedup included |

The kernel itself is the other thing worth reading: a 3-tier auth verifier chain (RS256 → HMAC → fail-closed introspection, bearer tokens SHA-256-hashed before caching — [`hugr-auth.ts`](packages/kernel/src/identity/hugr-auth.ts), ~1,400 lines of dedicated tests), distributed rate limiting over Durable Objects with deterministic sharding and anti-cascade fail-open ([`rate-limit.ts`](packages/kernel/src/mcp/rate-limit.ts)), and the full dispatch pipeline — CORS → pre-auth gate → auth → tier check → rate limit → Zod validation → provider build → format → audit ([`server.ts`](packages/kernel/src/mcp/server.ts)).

---

## Auth & credentials

- **Fail-closed PAT introspection.** Every worker validates the caller's PAT against an external introspection endpoint (the introspection provider) on each request. If the introspection endpoint is unreachable, auth fails closed. Scopes are derived from the caller's plan server-side — never read from the token.
- **BYOK, zero stored secrets.** Workers hold no provider credentials. The caller supplies provider creds via per-request headers; when they are absent, the call fails closed.

### Self-hosting (no external auth service needed)

Platform auth is a pluggable `IdentityProvider`, and the bundled one resolves its mode from env, strongest-first: **RS256 → HMAC → introspection** ([`hugr-auth.ts`](packages/kernel/src/identity/hugr-auth.ts)). The introspection mode is how all 37 workers ran in a multi-tenant deployment; a self-hoster needs none of it:

```bash
# 1. Set one secret on your worker (local HS256 verification, no network call)
wrangler secret put HUGR_INLINE_HMAC_SECRET

# 2. Mint your own tokens against it
tsx scripts/auth/mint-token.ts --alg HS256 --secret <secret> \
    --sub me --plan pro --scopes hugr:tools --ttl 3600

# Or asymmetric: generate a keypair, keep the private key, give workers only the public one
tsx scripts/auth/mint-token.ts gen-keypair --out-dir ./keys   # then set HUGR_INLINE_RS256_PUBLIC_KEY
```

Don't run a deployed worker with no auth at all: BYOK means callers bring their own provider keys, but an open worker on a public URL is a free proxy on *your* Cloudflare account. One HMAC secret is the floor.

---

## Deploy

Staged canary — `pilot → datadog → batch → saas → aws` — with a per-worker live smoke gate and auto-rollback, plus a synthetic uptime monitor scheduled in CI. v1.0.0 went live 2026-06-20.

---

## Testing & evidence

The 37 workers was tested to exhaustion before release, and every claim traces to a dated record in this repo. Raw JSON for bench runs lives in `scripts/load-test/results/`.

| What was tested | Record |
|---|---|
| Unit + integration — 8,538 passing, 1,928 credential-gated skips, 0 failing (v1.0.0 CI) | [CI run 27887641262](https://github.com/HumanGuardrail/HuGR_Tools/actions/runs/27887641262) |
| Live smoke against real provider APIs (BYOK read-only tokens; honest outcome taxonomy: OK / REACHED / DEGRADED / DENIED / FAIL) | [`docs/SMOKE_PILOT.md`](docs/SMOKE_PILOT.md) |
| Adversarial load, 20 scenarios (`bench:evil`) — e.g. 100,000 requests, 0 errors | [`docs/architecture/BENCHMARKS.md`](docs/architecture/BENCHMARKS.md) |
| Fault injection, 8 chaos scenarios (`bench:chaos`) — provider chaos, state corruption, memory pressure, clock skew, slow-network, schema floods | [`docs/architecture/CHAOS_BENCHMARKS.md`](docs/architecture/CHAOS_BENCHMARKS.md) |
| MCP spec conformance, 10 scenarios incl. the official SDK `Client` end-to-end (`bench:mcp`) | [`docs/architecture/MCP_CONFORMANCE.md`](docs/architecture/MCP_CONFORMANCE.md) |
| Mutation testing over kernel + shared, Stryker (`bench:mutation`) — full kill/survive breakdown published, including the unflattering rows | [`docs/architecture/MUTATION_BENCHMARKS.md`](docs/architecture/MUTATION_BENCHMARKS.md) |
| Security — black-box leak-hunt (~1,500 probes, zero credential leak in any response) + 6 targeted reviews: headers, TLS, protocol fuzzing, endpoints, auth bypass, wrangler config | [`docs/architecture/security-review/`](docs/architecture/security-review/) |
| Deploy verification — 37/37 workers pass `wrangler deploy --dry-run` | [`docs/deploy-verification.md`](docs/deploy-verification.md) |
| Also on record: security, observability, quality and supply-chain benches; Node 18 compat | [`docs/architecture/`](docs/architecture/) |

These records are point-in-time (each is dated). Provider APIs drift; the credential-gated integration suites re-verify against live APIs whenever run with real credentials.

---

## Quick start

```bash
# 1. Clone
git clone https://github.com/HumanGuardrail/HuGR_Tools.git
cd HuGR_Tools

# 2. Install (pnpm workspace)
pnpm install

# 3. Run all tests
pnpm -r test

# 4. Typecheck
pnpm -r typecheck

# 5. Run one package in dev mode (example: cloudflare)
pnpm -F @hugr/cloudflare dev
```

Requirements: Node >= 20 for development (CI runs Node 20; deploys use Node 22, required by wrangler 4). Worker code itself keeps Node 18 API compatibility, enforced by `check:node18` — that is why the workspace `engines` floor reads `>=18.17`.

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

## Status & honest assessment

**As a product.** This space is commoditizing — major providers now ship official MCP servers, so a third-party 630-tool fleet carries a real, ongoing maintenance surface. Deployment today is self-hosted: one Cloudflare account, with staging and prod isolated by name suffix only. Org-account isolation is a known, deferred decision.

**As an engineering artifact.** The notable part is the structure: 37 independently-deployable workers sharing one frozen kernel contract (HTTP, auth, rate limiting, error taxonomy, JSON-RPC dispatch — written once); a BYOK fail-closed multi-tenant credential model; staged deploys; the OpenAPI→MCP forge that generated the AWS surface; and the test / mutation / chaos / leak-hunt discipline behind it.

Test figures are from the v1.0.0 CI run on `main` (GitHub Actions run 27887641262, 2026-06-20): 8,538 passing, 1,928 skipped, 0 failing across 40 packages (kernel alone: 514). The skips are credential-gated provider-integration suites (`describe.skipIf(!HAS_CREDS)`) that run only with real provider credentials.

---

## Reference

| Document | Purpose |
|---|---|
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | High-level navigation hub — start here |
| [`docs/architecture/ADR-001-modular-monolith.md`](docs/architecture/ADR-001-modular-monolith.md) | Why modular monolith + shared kernel |
| [`docs/architecture/KERNEL_SPEC.md`](docs/architecture/KERNEL_SPEC.md) | Kernel API contracts (frozen) |
| [`docs/architecture/MIGRATION_PLAYBOOK.md`](docs/architecture/MIGRATION_PLAYBOOK.md) | How packages were migrated to `@hugr/kernel` |
| [`docs/handoff/HOST_INTEGRATION.md`](docs/handoff/HOST_INTEGRATION.md) | Integration contract with the host |
| [`CONTRIBUTING.md`](CONTRIBUTING.md) | Branching, commit format, ABORT rules, DoD |
| [`CHANGELOG.md`](CHANGELOG.md) | Version history |

---

## License

[MIT](LICENSE) — Copyright 2026 Gustavo Schneiter / HuGR
