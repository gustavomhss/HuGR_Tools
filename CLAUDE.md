# CLAUDE.md — repo working notes for AI agents

Monorepo of **37 MCP toolkit Cloudflare Workers** on a shared `@hugr/kernel`. Remote: `HumanGuardrail/HuGR_Tools`.

## Current production state (v1.0.0 live 2026-06-20, CHANGELOG #67)

- **Auth: Mode B introspection, LIVE.** Every worker validates the caller's the caller's PAT against the introspection provider's introspect endpoint `https://<your-introspect-endpoint>/internal/v1/auth/introspect` (header `x-hugr-internal-auth: <HUGR_INTROSPECT_AUTH_TOKEN>`, body `{ "token": <pat> }`, response `{ valid, tenant_id, plan }`). Implemented in `packages/kernel/src/identity/hugr-auth.ts`. Live workers are **introspect-only** (no HMAC/RS256 configured) → the introspection provider is the **sole** auth provider; auth fails closed if the introspection endpoint is unreachable. Scopes are **HuGR-derived from plan** (never taken from the token). Contract docs: `docs/handoff/INTROSPECT_AUTH_INTEGRATION_*.md`; ops: `docs/operations/INTROSPECT_CUTOVER_RUNBOOK.md`; architecture: `docs/architecture/AUTH_PROD.md`.
- **BYOK:** workers store no provider key; callers send provider creds as per-request headers; fail-closed.
- **CI:** GitHub-hosted (`ubuntu-latest`). Tests as of the v1.0.0 CI run: **8,538 passed / 1,928 credential-gated skips / 0 failed.**
- **Deploy:** `.github/workflows/deploy.yml` (staged canary, per-worker live smoke gate + auto-rollback). The introspect token is set on each worker from the `HUGR_INTROSPECT_AUTH_TOKEN` GitHub secret during deploy (`scripts/runner/deploy-package.sh`).

## ⚠️ Known DEFERRED hardening — do NOT "fix" unprompted

**Staging and prod currently share one Cloudflare account** (the account_id in each `wrangler.toml`) and **one the introspect endpoint service token**, isolated only by worker-name suffix: `hugr-*-staging` and `hugr-*-prod` coexist on the same account, distinguished by name.

Dedicated prod account + separate prod introspect token is a **known, deliberately deferred** hardening step (owner-tracked, 2026-06-20). It is intentional, not an oversight. **Leave this as-is until the owner asks for it.**

## Conventions

- Worker names come from each `packages/<pkg>/wrangler.toml` `[env.<env>].name` — NOT always `hugr-<pkg>-<env>` (the Datadog bundles are `hugr-datadog-{logs,monitors,dashboards}-<env>`). Never derive a worker name from the package name; read the toml.
- Secrets never go in the repo or in chat. Real provider tokens live in GitHub Secrets / your machine, not committed.
- `zod` is v4 across the workspace; `packages/forge` was migrated off v3 (the v3→v4 gotchas: 1-arg `z.record` → 2-arg, `.default({})` → `.prefault({})`, and `z.unknown()` object fields need explicit `.optional()`).
- Use PRs (squash) off `main`; CI must be green.
