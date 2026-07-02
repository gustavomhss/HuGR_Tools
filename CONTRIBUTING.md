# Contributing to HuGR Tools

This document explains how to contribute code and documentation to HuGR Tools (workspace root package: `hugr-tools`). Read it before opening a PR.

---

## 1. Branching model

- `main` is the integration branch. PRs merge here.
- Branch names follow `<type>/<scope>-<slug>`, e.g. `feat/cloudflare-zone-check`, `fix/kernel-auth-cache`, `docs/contributing`.
- One PR per logical change. PRs that touch multiple packages need a clear reason.

---

## 2. Commit format

Follow Conventional Commits. The scope is the package name or area:

```
feat(cloudflare): add cf_zone_readiness_check tool
fix(kernel): handle empty bearer token in inlineJwtIdentity
docs(repo): add CONTRIBUTING.md
chore(ci): pin node version to 20 in ci.yml
test(stripe): add integration suite for subscription tools
```

- `feat` — new tool or new capability in an existing module
- `fix` — bug fix (handler logic, error handling, import path)
- `docs` — documentation only (README, ADR, playbook)
- `chore` — build system, CI, deps, gitignore changes
- `test` — new or changed tests only; no production code change
- `refactor` — internal restructuring with no functional change

One commit per WP when executing roadmap work (see `docs/GOLIVE_ROADMAP.md §2.4`).

---

## 3. ABORT-on-precondition rule

**This rule is mandatory.** It was added after agent C created an inconsistent state during the kernel migration by attempting to "fix" a precondition that was out of scope (see `docs/architecture/MIGRATION_PLAYBOOK.md §Preconditions`).

**Before any work, verify your preconditions explicitly. If a precondition fails, STOP and report — do not attempt to create or fix it yourself.**

Example pattern (from the migration playbook):

```sh
[ -f packages/kernel/src/mcp/server.ts ] || { echo "ABORT: kernel/mcp/server.ts missing"; exit 1; }
```

Why: a missing precondition means either (a) an upstream WP has not landed yet, or (b) the repo is in an unexpected state. Both require the techlead to reconcile — not the agent.

When reporting an ABORT, include:
- Which precondition failed (exact command output)
- Your worktree path and branch name
- What you expected vs. what you found

Do not: recreate the missing file, work around it, or assume "it'll be fine."

---

## 4. No-god-file rule (500 LOC cap)

**Hard limit: no source file may exceed 500 lines of code** (excluding blank lines and comments).

This is enforced by construction in the kernel spec and the migration playbook. It exists because every time a god-file appeared in the migration — `tools/descriptions.ts`, `schemas/index.ts`, handler files with 800+ LOC — it caused cascading test failures and merge conflicts.

Specifically:

- **`tools/descriptions.ts` god-dict must not exist.** Each tool's description lives on its `ToolModule.description` inside `tools/tl_*/index.ts`.
- **`schemas/index.ts` god-dict must not exist.** Each tool's Zod schema is on `ToolModule.schema`.
- **Tool handlers > 500 LOC must be split.** Use the vertical-slice pattern:
  ```
  tools/tl_<name>/
    index.ts        # ToolModule (name, description, schema, handler) — < 50 LOC
    handler.ts      # orchestration — < 200 LOC
    fetchers.ts     # provider calls
    synthesize.ts   # aggregation + classification
    types.ts        # local types
    schema.ts       # Zod schema
    handler.test.ts
  ```

When you find a file approaching 300 LOC, consider splitting. Flag it in your PR description if you cannot split it (e.g., irreducible state machine). Do not silently push past 500 LOC.

---

## 5. Definition of Done (DoD)

A PR is not ready to merge unless every item applies:

**Code quality**
- [ ] No new file > 500 LOC.
- [ ] No `process.env` reads inside handlers or tool modules — only inside `buildProvider` factories and config helpers.
- [ ] No `any` in public exports. Internal `as any` casts must have an adjacent comment explaining why.
- [ ] Zod schemas validate user input at every public boundary.
- [ ] Error messages use `ToolExecutionError` only — never leak raw provider errors, paths, or tokens.

**Tests**
- [ ] All tests pass: `pnpm -r test` exits 0.
- [ ] Time-sensitive tests use `vi.useFakeTimers({ toFake: ["Date"] })`.
- [ ] Integration tests gate on env var presence via `describe.skipIf(!process.env.X)`.
- [ ] No new skipped tests that are not gated on missing credentials.

**Documentation**
- [ ] Every public API exported from `@hugr/kernel/*` has a JSDoc block with `@param`/`@returns`/`@throws`.
- [ ] Every new config option has a default documented and a sentence explaining when to deviate.
- [ ] Every doc cites file paths absolutely, not "see source code."

**Git hygiene**
- [ ] `git status -s` after your commit shows only the files your PR is supposed to touch.
- [ ] No stray files outside your declared scope.
- [ ] Commit message follows the format in section 2.

---

## 6. Adding a new tool

1. Identify the correct package (e.g., `packages/cloudflare/` for Cloudflare tools).
2. Create `src/tools/tl_<tool_name>/` with `index.ts`, `handler.ts`, `schema.ts`, `handler.test.ts` at minimum.
3. Add the `ToolModule` export to `src/manifest.ts`.
4. Follow the vertical-slice pattern from the KERNEL_SPEC (no imports from sibling tools).
5. Check the 500 LOC cap before committing.

Tools must not:
- Import `process.env` directly — use `ctx.provider` or `ctx.extras`.
- Import from other tools' directories.
- Define their own auth, rate limit, or JSON-RPC logic.
- Import from `@hugr/kernel` internals (only from the public module paths in `@hugr/kernel/tool`, `@hugr/kernel/formatter`, etc.).

---

## 7. Adding a new package

New packages must follow the same structure as existing toolkit packages. Use `packages/cloudflare/` as the canonical reference:

- `src/adapter/client.ts` — extends `BaseHttpClient` from `@hugr/kernel/http`
- `src/manifest.ts` — exports `tools: ToolModule[]`
- `src/server.ts` — thin call to `createServer(...)` from `@hugr/kernel/mcp`
- `src/tools/tl_*/` — one vertical slice per tool
- `package.json` — depends on `@hugr/kernel: workspace:*`
- `wrangler.toml` — canonical shape (see `docs/DEPLOYMENT.md`)

No new package may define its own `formatter/*`, `middleware/*`, or re-implement `createServer`. Those are kernel concerns.

---

## 8. Reference

| Document | What it covers |
|---|---|
| [`docs/architecture/ADR-001-modular-monolith.md`](docs/architecture/ADR-001-modular-monolith.md) | Architectural decision rationale |
| [`docs/architecture/KERNEL_SPEC.md`](docs/architecture/KERNEL_SPEC.md) | Kernel contracts (frozen API) |
| [`docs/architecture/MIGRATION_PLAYBOOK.md`](docs/architecture/MIGRATION_PLAYBOOK.md) | ABORT rules, migration steps, DoD for package migrations |
| [`docs/GOLIVE_ROADMAP.md`](docs/GOLIVE_ROADMAP.md) | Master contract for Phase 1 deliverables |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | High-level navigation hub |
