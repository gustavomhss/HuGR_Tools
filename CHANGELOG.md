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

**First stable release.** 37 MCP toolkit workers on a shared `@hugr/kernel`, with
end-to-end fail-closed auth and a bring-your-own-key credential model.

### Added

- **BYOK credential model** — workers store **no** provider key. Callers send provider
  credentials as per-request headers (e.g. `DD-API-KEY` + `DD-APPLICATION-KEY`, the AWS
  SigV4 set); they are request-scoped, never cached, never written onto a worker. Auth
  fails closed.
- **Pluggable introspection auth** — the caller's PAT is validated against an external
  introspect endpoint (`<your-introspect-endpoint>/internal/v1/auth/introspect`,
  service-token-gated via `x-hugr-internal-auth`). Tier→plan mapping and scopes are
  derived server-side from the plan, never taken from the token. Implemented in
  `packages/kernel/src/identity/hugr-auth.ts`.
- Per-package READMEs with resolved root-index links.

### Changed

- **CI moved to GitHub-hosted runners** (`ubuntu-latest`).
- **`zod` upgraded to v4** workspace-wide.
- Identity resolves strongest-first: RS256 → HMAC → remote introspection, all fail-closed.

### Security

- **F2 — no scope smuggling / no global superuser.** Scopes are derived from the caller's
  plan on **all** auth paths (introspect, HMAC, RS256), never trusted from the token; the
  global `*` scope was removed from the authorization gate so a smuggled `*` grants nothing.
- **Per-IP pre-auth flood gate** enabled across all 37 workers.
- **Fail-closed auth** — if the introspection endpoint is unreachable/timeout/non-OK,
  authentication fails closed (`auth_failed`); a short client-side cache (≤60s) softens
  transient blips.
- Provider secrets are never committed — supplied per-request (BYOK) or via the host's
  secret store.

---

## [0.1.0] - 2026-05-28

### Added

Completed the kernel migration and established `hugr-toolkits` as a 38-package monorepo of MCP toolkits. The migration replaced 33 independent copies of duplicated infrastructure (`client.ts`, `formatter/errors.ts`, `constants.ts`, `server.ts`, auth middleware, and rate-limit middleware) with a single shared `@hugr/kernel` package that provides ports-and-adapters infrastructure — `BaseHttpClient` with retry and circuit breaker, `ToolExecutionError` + `handleError` + `sanitizeForError`, `createServer` (the full JSON-RPC 2.0 MCP lifecycle including CORS, identity, dispatch, input validation, graceful degradation), the `ToolModule` / `ToolContext` / `ToolResult` contracts, and the `inlineJwtIdentity` identity provider. Each of the 37 toolkit packages now exposes a single `manifest.ts` that lists its `ToolModule[]` entries — the integration surface for an HTTP federation bridge. At cutover: 552 tools across Cloudflare (84), Stripe (50), Vercel (40), PagerDuty (34), Sentry (27), Supabase (35), 26 AWS surface packages (295 tools combined), and the Datadog family (apm, logs, monitors, dashboards, core — 83 tools); 5,978 tests passing, 0 fails, ~1,558 integration tests skipped pending real provider credentials.

[Unreleased]: https://github.com/HumanGuardrail/HuGR_Tools/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/HumanGuardrail/HuGR_Tools/compare/v0.1.0...v1.0.0
[0.1.0]: https://github.com/HumanGuardrail/HuGR_Tools/releases/tag/v0.1.0
