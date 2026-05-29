# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

SemVer is per-bundle: each package under `packages/` versions independently.
Root-level entries in this file track monorepo-wide milestones.

---

## [Unreleased]

---

## [0.1.0] - 2026-05-28

### Added

Completed the kernel migration and established `hugr-toolkits` as a 38-package monorepo of MCP toolkits. The migration replaced 33 independent copies of duplicated infrastructure (`client.ts`, `formatter/errors.ts`, `constants.ts`, `server.ts`, auth middleware, and rate-limit middleware) with a single shared `@hugr/kernel` package that provides ports-and-adapters infrastructure — `BaseHttpClient` with retry and circuit breaker, `ToolExecutionError` + `handleError` + `sanitizeForError`, `createServer` (the full JSON-RPC 2.0 MCP lifecycle including CORS, identity, dispatch, input validation, graceful degradation), the `ToolModule` / `ToolContext` / `ToolResult` contracts, and the `inlineJwtIdentity` identity provider. Each of the 37 toolkit packages now exposes a single `manifest.ts` that lists its `ToolModule[]` entries — the integration surface for an HTTP federation bridge. At cutover: 552 tools across Cloudflare (84), Stripe (50), Vercel (40), PagerDuty (34), Sentry (27), Supabase (35), 26 AWS surface packages (295 tools combined), and the Datadog family (apm, logs, monitors, dashboards, core — 83 tools); 5,978 tests passing, 0 fails, ~1,558 integration tests skipped pending real provider credentials.

[0.1.0]: https://github.com/humangr/hugr-toolkits/releases/tag/v0.1.0
[Unreleased]: https://github.com/humangr/hugr-toolkits/compare/v0.1.0...HEAD
