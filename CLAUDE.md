# CLAUDE.md — repo working notes for AI agents

Monorepo of **37 MCP toolkit Cloudflare Workers** on a shared `@hugr/kernel`. Remote: `HumanGuardrail/HuGR_Tools`.

## Overview

- **Auth: pluggable `IdentityProvider`, fail-closed.** The kernel resolves its mode strongest-first — RS256 → HMAC → remote introspection (`packages/kernel/src/identity/hugr-auth.ts`). A self-hoster needs only `HUGR_INLINE_HMAC_SECRET` (local HS256 verification, no network call). Scopes are derived server-side from the caller's plan, never read from the token.
- **BYOK:** workers store no provider key; callers send provider creds as per-request headers; fail-closed.
- **CI:** GitHub-hosted (`ubuntu-latest`); `ci.yml` runs the workspace test suite. Reference figures: 8,538 passed / 1,928 credential-gated skips / 0 failed.
- **Deploy:** each package is a standard Cloudflare Worker — `wrangler dev` locally, or `wrangler deploy --env <env>` to your own account. The committed `wrangler.toml` values (account_id, introspect URL) are placeholders — fill in your own.

## Conventions

- Worker names come from each `packages/<pkg>/wrangler.toml` `[env.<env>].name` — NOT always `hugr-<pkg>-<env>` (the Datadog bundles are `hugr-datadog-{logs,monitors,dashboards}-<env>`). Never derive a worker name from the package name; read the toml.
- Secrets never go in the repo or in chat. Real provider tokens live in GitHub Secrets / your machine, not committed.
- `zod` is v4 across the workspace (v3→v4 gotchas: 1-arg `z.record` → 2-arg, `.default({})` → `.prefault({})`, and `z.unknown()` object fields need explicit `.optional()`).
- Use PRs (squash) off `main`; CI must be green.
