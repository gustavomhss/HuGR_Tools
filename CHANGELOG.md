# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

SemVer is per-bundle: each package under `packages/` versions independently.
Root-level entries in this file track monorepo-wide milestones.

---

## [Unreleased]

---

## [1.0.0] - 2026-06-20

**Production release.** All 37 MCP toolkit workers run live on Cloudflare (staging +
prod), authenticated end-to-end, deployed through a guarded pipeline, and watched by a
synthetic monitor.

### Added

- **BYOK credential model** — workers store **no** provider key. Callers send provider
  credentials as per-request headers (e.g. `DD-API-KEY` + `DD-APPLICATION-KEY`, the AWS
  SigV4 set); they are request-scoped, never cached, never written onto a worker. Auth
  fails closed.
- **Mode B introspection auth** (the sole identity provider) — every request's
  the caller's PAT is validated against `<your-introspect-endpoint>/internal/v1/auth/introspect`
  (service-token-gated via `x-hugr-internal-auth`). Tier→plan mapping and scopes are
  **HuGR-derived from the plan**, never taken from the token. Implemented in
  `packages/kernel/src/identity/hugr-auth.ts`; contract in `docs/architecture/AUTH_PROD.md`
  §2.1 and `docs/handoff/INTROSPECT_AUTH_INTEGRATION_*.md`.
- **Staged-canary deploy pipeline** (`.github/workflows/deploy.yml`) — `single` and
  `staged` modes; the staged path rolls out pilot → datadog → saas → aws-core → aws-ext,
  each worker smoke-gated live with automatic rollback on failure. The introspect service
  token is set per-worker from GitHub Secrets at deploy (`scripts/runner/deploy-package.sh`).
- **Synthetic monitor** (`.github/workflows/synthetic-monitor.yml` +
  `scripts/monitor/synthetic-check.sh`) — probes all 37 workers every ~15 min for uptime, auth
  enforcement, and introspection-path health (`auth_invalid` = green; `auth_failed` = the introspection provider
  down). A red run is the alert. No secrets required.
- Per-package READMEs with resolved root-index links.

### Changed

- **CI moved to GitHub-hosted runners** (`ubuntu-latest`); the self-hosted Mac runner is
  retired.
- **`zod` upgraded to v4** workspace-wide; `packages/forge` migrated off v3.
- Auth provider swapped from the planned in-house path to the introspect endpoint (sole
  provider; live workers are introspect-only, no HMAC/RS256 configured).

### Security

- **F2 — no scope smuggling / no global superuser.** Scopes are derived from the caller's
  plan on **all** auth paths (introspect, HMAC, RS256), never trusted from the token; the
  global `*` scope was removed from the authorization gate so a smuggled `*` grants nothing.
- **Per-IP pre-auth flood gate** enabled across all 37 workers.
- **Fail-closed auth** — if the introspection endpoint is unreachable/timeout/non-OK, authentication fails
  closed (`auth_failed`); a short client-side cache (≤60s) softens transient blips.
- Provider secrets live only in GitHub Secrets / your machine — never
  committed; deploy sets them via `wrangler secret put`, never echoed.

### Fixed

- `deploy.yml`: removed duplicate `AWS_*` env keys that made `single`-mode dispatch
  un-parseable (#65); bumped deploy jobs to Node 22 for wrangler 4.x (#66).
- `deploy-package.sh`: worker name is read from `wrangler.toml [env.<env>].name` and fails
  loud if empty — the Datadog bundles are `hugr-datadog-{logs,monitors,dashboards}`, not
  `hugr-<pkg>`.

### Known limitations (deferred, tracked)

- **Staging and prod are not isolated** — both fleets share one Cloudflare account
  (`[cloudflare-account-id]`, a personal account) and one introspect endpoint + service token.
  A compromise/outage hits both tiers. The owner will resolve this later (dedicated org CF
  account for prod + a separate prod introspect token). See `CLAUDE.md`.

---

## [0.1.0] - 2026-05-28

### Added

Completed the kernel migration and established `hugr-toolkits` as a 38-package monorepo of MCP toolkits. The migration replaced 33 independent copies of duplicated infrastructure (`client.ts`, `formatter/errors.ts`, `constants.ts`, `server.ts`, auth middleware, and rate-limit middleware) with a single shared `@hugr/kernel` package that provides ports-and-adapters infrastructure — `BaseHttpClient` with retry and circuit breaker, `ToolExecutionError` + `handleError` + `sanitizeForError`, `createServer` (the full JSON-RPC 2.0 MCP lifecycle including CORS, identity, dispatch, input validation, graceful degradation), the `ToolModule` / `ToolContext` / `ToolResult` contracts, and the `inlineJwtIdentity` identity provider. Each of the 37 toolkit packages now exposes a single `manifest.ts` that lists its `ToolModule[]` entries — the integration surface for an HTTP federation bridge. At cutover: 552 tools across Cloudflare (84), Stripe (50), Vercel (40), PagerDuty (34), Sentry (27), Supabase (35), 26 AWS surface packages (295 tools combined), and the Datadog family (apm, logs, monitors, dashboards, core — 83 tools); 5,978 tests passing, 0 fails, ~1,558 integration tests skipped pending real provider credentials.

[Unreleased]: https://github.com/HumanGuardrail/HuGR_Tools/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/HumanGuardrail/HuGR_Tools/compare/v0.1.0...v1.0.0
[0.1.0]: https://github.com/HumanGuardrail/HuGR_Tools/releases/tag/v0.1.0
