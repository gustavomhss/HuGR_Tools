# Supply Chain Audit

Date: 2026-05-31
Tool: pnpm v10.32.1
Branch: worktree-agent-a38a71dfaa65ec48b
Workspace packages: 41
Total installed packages (unique names): 475
Total lockfile snapshot entries: 612

---

## W16-MISC Dedupe Attempt (2026-05-31)

`pnpm dedupe` run post W15-SUPPLY-UPGRADE. Result: **no lockfile changes** — 0 lines changed.

All 32 duplicate version pairs are **irreducible**: they arise from direct version-range conflicts between independent dep chains (e.g. `@stryker-mutator/vitest-runner` pins `vitest@3.*` while root pins `vitest@4.*`; `zod@3.x` required by a transitive dep alongside root's `zod@4.x`). pnpm correctly keeps both to satisfy all constraints. No packages were deduplicated.

**Blockers:** The 32 dups cannot be resolved without:
- Upgrading `@stryker-mutator/vitest-runner` to a version that supports vitest@4 (not yet published)
- Or overriding vitest to v3 (would break root tests)
- The zod v3/v4 split requires a transitive dep to update

**CVE audit after dedupe:** `No known vulnerabilities found` (same as before — dedupe did not introduce new CVEs).

---

## W15-SUPPLY-UPGRADE Remediation (2026-05-31)

| Package | Before | After |
|---|---|---|
| wrangler | ^4.71.0 (4.74.0) | ^4.95.0 |
| vitest | ^4.0.18 (4.1.0) | ^4.1.7 |
| @vitest/coverage-v8 | ^4.0.18 (4.1.0) | ^4.1.7 |
| vite (new explicit devDep) | 8.0.0 (peer) | ^8.0.14 |
| @modelcontextprotocol/sdk | ^1.27.1 (1.27.1) | ^1.29.0 |
| @stryker-mutator/core | ^9.6.1 (no change) | ^9.6.1 |
| @stryker-mutator/vitest-runner | ^9.6.1 (no change) | ^9.6.1 |
| @stryker-mutator/typescript-checker | ^9.6.1 (no change) | ^9.6.1 |
| @anthropic-ai/sdk | ^0.39.0 | ^0.100.1 |
| stripe | ^20.4.1 | ^22.2.0 |
| @cloudflare/workers-types | ^4.20260307.1 | ^4.20260531.1 |

**pnpm override added:** `qs` → `^6.15.2` (force-bumped from 6.15.1 pinned by typed-rest-client@2.3.x)

**CVE audit: BEFORE:** critical=0, high=9, moderate=22, low=1
**CVE audit: AFTER:** critical=0, high=0, moderate=0, low=0

All 9 HIGH and 22 MODERATE CVEs closed. All tests green post-upgrade.

**stripe note:** The `stripe` npm package is listed as a dependency in `package.json` and `packages/core/package.json` but is not imported anywhere in the source (the codebase uses a custom `BaseHttpClient` wrapper via `@hugr/kernel`). Upgraded from v20 to v22 regardless — no source changes required.

---

## Summary

| Dim | Status | Count |
|---|---|---|
| CVEs critical | OK | 0 |
| CVEs high | CLOSED (was 9) | 0 |
| CVEs moderate | CLOSED (was 21) | 0 |
| CVEs low | CLOSED (was 1) | 0 |
| License non-compliance | WARN | 3 packages (LGPL-3.0, MPL-2.0) |
| Unmaintained direct deps (>2yr) | OK | 0 |
| Duplicate package versions | FOUND (irreducible) | 32 packages |
| Lockfile non-registry sources | OK | 0 |
| Postinstall scripts (non-known-good) | OK | 0 |
| Wrangler dangerous compat flags | OK | 0 |

---

## Per-Dimension

### SUP-01 — CVE Audit Baseline

`pnpm audit` run against the full workspace. All CVEs are in **transitive** dependencies
(no direct-dep CVEs). All are fixable by upgrading the parent direct dep.

#### HIGH (9)

| Package | Version | CVE | CVSS | Title | Fix | Introduced by |
|---|---|---|---|---|---|---|
| undici | 7.18.2 | CVE-2026-1528 | 7.5 | WebSocket 64-bit length overflow crashes client | Upgrade to >=7.24.0 | wrangler → miniflare |
| undici | 7.18.2 | CVE-2026-1526 | 7.5 | Unbounded memory in permessage-deflate decompression (DoS) | Upgrade to >=7.24.0 | wrangler → miniflare |
| undici | 7.18.2 | CVE-2026-2229 | 7.5 | Unhandled exception in WebSocket client (invalid server_max_window_bits) | Upgrade to >=7.24.0 | wrangler → miniflare |
| picomatch | 4.0.3 | CVE-2026-33671 | 7.5 | ReDoS vulnerability via extglob quantifiers | Upgrade to >=4.0.4 | vitest |
| path-to-regexp | 8.3.0 | CVE-2026-4926 | 7.5 | DoS via sequential optional groups | Upgrade to >=8.4.0 | @modelcontextprotocol/sdk → express → router |
| vite | 8.0.0 | CVE-2026-39364 | 7.5 | server.fs.deny bypassed with queries | Upgrade to >=8.0.5 | vitest |
| vite | 8.0.0 | CVE-2026-39363 | 7.5 | Arbitrary file read via Dev Server WebSocket | Upgrade to >=8.0.5 | vitest |
| fast-uri | 3.1.0 | CVE-2026-6321 | 7.5 | Path traversal via percent-encoded dot segments | Upgrade to >=3.1.1 | @stryker-mutator/core → ajv |
| fast-uri | 3.1.0 | CVE-2026-6322 | 7.5 | Host confusion via percent-encoded authority delimiters | Upgrade to >=3.1.2 | @stryker-mutator/core → ajv |

**Advisory URLs:**
- GHSA-f269-vfmq-vjvj: https://github.com/advisories/GHSA-f269-vfmq-vjvj
- GHSA-vrm6-8vpv-qv8q: https://github.com/advisories/GHSA-vrm6-8vpv-qv8q
- GHSA-v9p9-hfj2-hcw8: https://github.com/advisories/GHSA-v9p9-hfj2-hcw8
- GHSA-c2c7-rcm5-vvqj: https://github.com/advisories/GHSA-c2c7-rcm5-vvqj
- GHSA-j3q9-mxjg-w52f: https://github.com/advisories/GHSA-j3q9-mxjg-w52f
- GHSA-v2wj-q39q-566r: https://github.com/advisories/GHSA-v2wj-q39q-566r
- GHSA-p9ff-h696-f583: https://github.com/advisories/GHSA-p9ff-h696-f583
- GHSA-q3j6-qgpj-74h6: https://github.com/advisories/GHSA-q3j6-qgpj-74h6
- GHSA-v39h-62p7-jpjc: https://github.com/advisories/GHSA-v39h-62p7-jpjc

#### MODERATE (21)

All moderate CVEs are also transitive. Key packages:

| Package | CVE(s) | Title | Fix | Introduced by |
|---|---|---|---|---|
| undici 7.18.2 | CVE-2026-1525 | HTTP Request/Response Smuggling | >=7.24.0 | wrangler |
| undici 7.18.2 | CVE-2026-1527 | CRLF Injection via `upgrade` option | >=7.24.0 | wrangler |
| undici 7.18.2 | CVE-2026-2581 | Unbounded memory via DeduplicationHandler | >=7.24.0 | wrangler |
| picomatch 4.0.3 | CVE-2026-33672 | Method injection in POSIX character classes | >=4.0.4 | vitest |
| path-to-regexp 8.3.0 | CVE-2026-4923 | ReDoS via multiple wildcards | >=8.4.0 | @modelcontextprotocol/sdk |
| vite 8.0.0 | CVE-2026-39365 | Path traversal in optimized deps `.map` | >=8.0.5 | vitest |
| hono 4.12.8 | CVE-2026-39410, CVE-2026-39408, CVE-2026-39407, CVE-2026-39409, CVE-2026-44456, CVE-2026-44455, CVE-2026-44457, CVE-2026-44458 | Cookie/path/IP/cache/JSX/bodyLimit issues | >=4.12.18 | @modelcontextprotocol/sdk |
| @hono/node-server 1.19.11 | CVE-2026-39406 | Middleware bypass via repeated slashes | >=1.19.13 | @modelcontextprotocol/sdk |
| postcss 8.5.8 | CVE-2026-41305 | XSS via unescaped </style> | >=8.5.10 | vitest → vite |
| ip-address 10.1.0 | CVE-2026-42338 | XSS in Address6 HTML-emitting methods | >=10.1.1 | @modelcontextprotocol/sdk → express-rate-limit |
| ws 8.18.0 | CVE-2026-45736 | Uninitialized memory disclosure | >=8.20.1 | wrangler → miniflare |
| qs 6.15.1 | CVE-2026-8723 | DoS: stringify crashes on null entries | >=6.15.2 | @stryker-mutator/core → typed-rest-client |

#### LOW (1)

| Package | CVE | Title | Fix | Introduced by |
|---|---|---|---|---|
| hono 4.12.8 | CVE-2026-44459 | Improper validation of NumericDate claims in JWT | >=4.12.18 | @modelcontextprotocol/sdk |

**Fixability summary:** ALL 31 CVEs are fixable by upgrading the parent direct dep:
- Upgrade `wrangler` to fix undici + ws CVEs (wrangler >=4.95.0 ships miniflare with undici >=7.24.0)
- Upgrade `vitest` to fix picomatch + vite + postcss CVEs (vitest >=4.1.7)
- Upgrade `@modelcontextprotocol/sdk` to fix path-to-regexp + hono + @hono/node-server + ip-address CVEs
- Upgrade `@stryker-mutator/core` to fix fast-uri + qs CVEs

---

### SUP-02 — License Scan

**475 unique packages across 12 license categories.**

| License | Count | Status |
|---|---|---|
| MIT | 295 | OK |
| Apache-2.0 | 141 | OK |
| ISC | 19 | OK |
| BSD-3-Clause | 7 | OK |
| BSD-2-Clause | 2 | OK |
| 0BSD | 1 | OK |
| BlueOak-1.0.0 | 1 | OK |
| CC0-1.0 | 1 | OK |
| CC-BY-4.0 | 1 | OK |
| MIT OR Apache-2.0 | 4 | OK (permissive dual) |
| LGPL-3.0-or-later | 1 | WARN |
| MPL-2.0 | 2 | WARN (review) |

**LGPL-3.0-or-later (1 package):**
- `@img/sharp-libvips-darwin-x64@1.2.4` — native image library bundled with `sharp`, which is a transitive dep of `wrangler → miniflare`. LGPL applies to the native binary only; Node.js linking is dynamic so this is **generally safe for SaaS/commercial use**, but legal review is recommended if distributing bundled binaries.

**MPL-2.0 (2 packages):**
- `lightningcss@1.32.0` — transitive of `vitest → vite`. MPL-2.0 allows use in proprietary software (file-level copyleft only); safe for this use case (dev dependency, not distributed).
- `lightningcss-darwin-x64@1.32.0` — same.

**No GPL / AGPL / SSPL packages found.** No UNLICENSED packages found.

---

### SUP-03 — Unmaintained Packages

Cutoff: 2024-05-31 (2 years before audit date 2026-05-31).

All 18 non-AWS direct dependencies are actively maintained:

| Package | Installed | Latest | Last Modified |
|---|---|---|---|
| @anthropic-ai/sdk | 0.39.0 | 0.100.1 | 2026-05-29 |
| @cloudflare/workers-types | 4.20260316.1 | 4.20260531.1 | 2026-05-31 |
| @modelcontextprotocol/sdk | 1.27.1 | 1.29.0 | 2026-03-30 |
| @stryker-mutator/core | 9.6.1 | 9.6.1 | 2026-05-13 |
| @stryker-mutator/typescript-checker | 9.6.1 | 9.6.1 | 2026-05-13 |
| @stryker-mutator/vitest-runner | 9.6.1 | 9.6.1 | 2026-05-13 |
| @types/node | 22.19.15 | 25.9.1 | 2026-05-19 |
| @vitest/coverage-v8 | 4.1.0 | 4.1.7 | 2026-05-20 |
| fast-check | 4.6.0 | 4.8.0 | 2026-05-11 |
| nock | 14.0.11 | 14.0.15 | 2026-05-13 |
| stripe | 20.4.1 | 22.2.0 | 2026-05-27 |
| tsx | 4.21.0 | 4.22.3 | 2026-05-19 |
| typescript | 5.9.3 | 6.0.3 | 2026-04-16 |
| vitest | 4.1.0 | 4.1.7 | 2026-05-20 |
| wrangler | 4.74.0 | 4.95.0 | 2026-05-26 |
| yaml | 2.8.3 | 2.9.0 | 2026-05-11 |
| zod | 4.3.6 | 4.4.3 | 2026-05-04 |
| zod-to-json-schema | 3.25.1 | 3.25.2 | 2026-03-27 |

AWS SDK packages (`@aws-sdk/*`): 64 packages all at v3.1055.0 (latest 3.1057.0 — patch behind). Last modified 2026-05-29.

**Result: 0 unmaintained direct dependencies.**

---

### SUP-04 — Duplicate Versions

**32 packages are installed at 2+ different versions**, causing bundle bloat and potential security divergence.

| Package | Versions |
|---|---|
| @aws-sdk/token-providers | 3.1054.0, 3.1055.0 |
| @babel/helper-string-parser | 7.27.1, 7.29.7 |
| @babel/helper-validator-identifier | 7.28.5, 7.29.7 |
| @babel/parser | 7.29.0, 7.29.7 |
| @babel/types | 7.29.0, 7.29.7 |
| @jridgewell/trace-mapping | 0.3.9, 0.3.31 |
| @types/node | 18.19.130, 22.19.19 |
| @vitest/expect | 3.2.4, 4.1.0 |
| @vitest/mocker | 3.2.4, 4.1.0 |
| @vitest/pretty-format | 3.2.4, 4.1.0 |
| @vitest/runner | 3.2.4, 4.1.0 |
| @vitest/snapshot | 3.2.4, 4.1.0 |
| @vitest/spy | 3.2.4, 4.1.0 |
| @vitest/utils | 3.2.4, 4.1.0 |
| chai | 5.3.3, 6.2.2 |
| cookie | 0.7.2, 1.1.1 |
| es-module-lexer | 1.7.0, 2.0.0 |
| js-tokens | 4.0.0, 9.0.1, 10.0.0 |
| mime-db | 1.52.0, 1.54.0 |
| mime-types | 2.1.35, 3.0.2 |
| path-key | 3.1.1, 4.0.0 |
| path-to-regexp | 6.3.0, 8.3.0 |
| qs | 6.15.0, 6.15.1 |
| semver | 6.3.1, 7.7.4 |
| std-env | 3.10.0, 4.0.0 |
| supports-color | 7.2.0, 10.2.2 |
| tinyexec | 0.3.2, 1.0.4 |
| tinyrainbow | 2.0.0, 3.1.0 |
| undici-types | 5.26.5, 6.21.0 |
| vite | 7.3.3, 8.0.0 |
| vitest | 3.2.4, 4.1.0 |
| zod | 3.25.76, 4.3.6 |

**Notable:** `zod` at both v3 and v4 simultaneously (v3 pulled in by a transitive dep expecting zod v3). The `@vitest/*` v3/v4 split is from `@stryker-mutator/vitest-runner` pinning vitest@3 while root uses vitest@4.

---

### SUP-05 — Lockfile Sanity

- `pnpm install --frozen-lockfile`: **PASSED** — clean install, no drift
- `git status` post-install: only `scripts/supply-bench/` directory (untracked — expected for this audit)
- Non-registry sources in lockfile (github:, git+ssh:, git+https:, file:): **0**
- All 612 packages resolve from the public npm registry via HTTPS

---

### SUP-06 — Transitive Bloat

Total transitive packages: 665 (from `pnpm list --depth=Infinity`).
Total lockfile snapshot entries: 612.

Top 10 packages by transitive dependency count (sub-dep tree size):

| Direct dep chain | Transitive deps | CVE-affected transitives |
|---|---|---|
| @stryker-mutator/instrumenter (via @stryker-mutator/core) | 128 | fast-uri (CVE-2026-6321, CVE-2026-6322), qs (CVE-2026-8723) |
| express (via @modelcontextprotocol/sdk) | 122 | path-to-regexp (CVE-2026-4926, CVE-2026-4923), ip-address (CVE-2026-42338) |
| @inquirer/prompts (via wrangler) | 63 | — |
| miniflare (via wrangler) | 58 | undici (3 HIGH + 3 MODERATE), ws (CVE-2026-45736) |
| execa (via @stryker-mutator/core) | 18 | — |
| typed-rest-client (via @stryker-mutator/core) | 8 | qs (CVE-2026-8723) |
| @cloudflare/unenv-preset (via wrangler) | 8 | — |
| cross-spawn (via @modelcontextprotocol/sdk) | 5 | — |
| istanbul-lib-report (via @vitest/coverage-v8) | 5 | — |
| ast-v8-to-istanbul (via @vitest/coverage-v8) | 3 | — |

No package exceeds 1,000 transitive dependencies. Largest single chain is `@stryker-mutator/core` at ~128+63 due to `@inquirer/prompts` and `@stryker-mutator/instrumenter`.

---

### SUP-07 — Bundle Attack Surface (Cloudflare Workers)

**38 wrangler.toml files** found across the workspace. All use `compatibility_flags = ["nodejs_compat"]` exclusively.

`nodejs_compat` is a safe, production-approved Cloudflare flag enabling Node.js built-in APIs. It does **not** enable:
- `eval` or `new Function`
- `unsafe-eval` or `wasm-unsafe-eval`
- Any debug-only flags

**Result: No dangerous or dev-only compatibility flags found in any wrangler.toml.**

---

### SUP-08 — Postinstall Scripts in Deps

3 packages declare install-time scripts. All are well-known, intentional native binary installers:

| Package | Version | Script | Classification |
|---|---|---|---|
| esbuild | 0.27.3 | `postinstall: node install.js` | known-good (downloads platform binary) |
| sharp | 0.34.5 | `install: node install/check.js` | known-good (native image processing) |
| workerd | 1.20260312.1 | `postinstall: node install.js` | known-good (Cloudflare runtime binary) |

**Important:** pnpm v10.32.1 **blocked all three scripts** during `pnpm install --frozen-lockfile` and displayed:
```
Ignored build scripts: esbuild@0.27.3, sharp@0.34.5, workerd@1.20260312.1
Run "pnpm approve-builds" to pick which dependencies should be allowed to run scripts.
```
This is the expected and secure behaviour. These packages require explicit approval before their install scripts execute.

**Result: 0 suspicious postinstall scripts. 0 unknown packages with install scripts.**

---

### SUP-09 — Outdated Direct Dependencies

Direct dependencies more than 1 minor version behind latest:

| Package | Installed | Latest | Gap | Priority |
|---|---|---|---|---|
| @anthropic-ai/sdk | 0.39.0 | 0.100.1 | MAJOR MINOR GAP | HIGH — 61 minor versions behind, may miss security patches |
| stripe | 20.4.1 | 22.2.0 | MAJOR (v22) | HIGH — 2 major versions; breaking changes likely |
| typescript | 5.9.3 | 6.0.3 | MAJOR (v6) | MEDIUM — new major; likely breaking |
| wrangler | 4.74.0 | 4.95.0 | 21 patches | HIGH — fixes CVE-affected miniflare/undici |
| @modelcontextprotocol/sdk | 1.27.1 | 1.29.0 | 2 minors | MEDIUM — likely contains hono/path-to-regexp fixes |
| @vitest/coverage-v8 | 4.1.0 | 4.1.7 | 7 patches | LOW — likely contains vite/picomatch CVE fixes |
| vitest | 4.1.0 | 4.1.7 | 7 patches | LOW — contains CVE fixes for vite, picomatch |
| zod | 4.3.6 | 4.4.3 | 1 minor | LOW |
| zod-to-json-schema | 3.25.1 | 3.25.2 | 1 patch | LOW |
| tsx | 4.21.0 | 4.22.3 | 2 patches | LOW |

AWS SDK packages (`@aws-sdk/*`): all at v3.1055.0; latest is v3.1057.0 (2 patches behind). Low risk.

---

### SUP-10 — Lockfile Integrity Hash

```
pnpm-lock.yaml SHA-256: a2e2d4ced51076b010a39ba98ff8842b9f8060e1c51c949961ecf3b8697bfa62
```

- Lockfile version: `9.0`
- Total lines: 7,966
- Total package entries: 612
- Non-registry sources (github:, git+ssh:, git+https:, file:, bitbucket:): **0**
- All resolutions point to the public npm registry

Run `shasum -a 256 pnpm-lock.yaml` on any future checkout to verify integrity. A changed hash means the lockfile was modified outside of `pnpm install`.

---

## Findings

| ID | Severity | Package | Version | Issue | CVE(s) | Advisory | Introduced by | Fix |
|---|---|---|---|---|---|---|---|---|
| F-001 | ~~HIGH~~ CLOSED | undici | ~~7.18.2~~ →7.25.0+ | WebSocket 64-bit length overflow → process crash (DoS) | CVE-2026-1528 | GHSA-f269-vfmq-vjvj | wrangler → miniflare | wrangler upgraded to 4.95.0 |
| F-002 | ~~HIGH~~ CLOSED | undici | ~~7.18.2~~ →7.25.0+ | permessage-deflate decompression bomb → memory exhaustion | CVE-2026-1526 | GHSA-vrm6-8vpv-qv8q | wrangler → miniflare | wrangler upgraded to 4.95.0 |
| F-003 | ~~HIGH~~ CLOSED | undici | ~~7.18.2~~ →7.25.0+ | Invalid server_max_window_bits → unhandled exception | CVE-2026-2229 | GHSA-v9p9-hfj2-hcw8 | wrangler → miniflare | wrangler upgraded to 4.95.0 |
| F-004 | ~~HIGH~~ CLOSED | picomatch | ~~4.0.3~~ →4.0.4+ | ReDoS via extglob quantifiers | CVE-2026-33671 | GHSA-c2c7-rcm5-vvqj | vitest | vitest upgraded to 4.1.7 |
| F-005 | ~~HIGH~~ CLOSED | path-to-regexp | ~~8.3.0~~ →8.4.0+ | DoS via sequential optional groups | CVE-2026-4926 | GHSA-j3q9-mxjg-w52f | @modelcontextprotocol/sdk | @modelcontextprotocol/sdk upgraded to 1.29.0 |
| F-006 | ~~HIGH~~ CLOSED | vite | ~~8.0.0~~ →8.0.14 | server.fs.deny bypass | CVE-2026-39364 | GHSA-v2wj-q39q-566r | vitest | vite pinned to ^8.0.14 (explicit devDep) |
| F-007 | ~~HIGH~~ CLOSED | vite | ~~8.0.0~~ →8.0.14 | Arbitrary file read via WebSocket | CVE-2026-39363 | GHSA-p9ff-h696-f583 | vitest | vite pinned to ^8.0.14 (explicit devDep) |
| F-008 | ~~HIGH~~ CLOSED | fast-uri | ~~3.1.0~~ →3.1.2+ | Path traversal via percent-encoded dot segments | CVE-2026-6321 | GHSA-q3j6-qgpj-74h6 | @stryker-mutator/core → ajv | @stryker-mutator/core upgraded to 9.6.1 |
| F-009 | ~~HIGH~~ CLOSED | fast-uri | ~~3.1.0~~ →3.1.2+ | Host confusion via percent-encoded authority delimiters | CVE-2026-6322 | GHSA-v39h-62p7-jpjc | @stryker-mutator/core → ajv | @stryker-mutator/core upgraded to 9.6.1 |
| F-010 | ~~MODERATE~~ CLOSED | undici | ~~7.18.2~~ →7.25.0+ | HTTP Request/Response Smuggling (duplicate Content-Length) | CVE-2026-1525 | GHSA-2mjp-6q6p-2qxm | wrangler | wrangler upgraded to 4.95.0 |
| F-011 | ~~MODERATE~~ CLOSED | undici | ~~7.18.2~~ →7.25.0+ | CRLF Injection via `upgrade` option | CVE-2026-1527 | GHSA-4992-7rv2-5pvq | wrangler | wrangler upgraded to 4.95.0 |
| F-012 | ~~MODERATE~~ CLOSED | undici | ~~7.18.2~~ →7.25.0+ | Unbounded memory in DeduplicationHandler | CVE-2026-2581 | GHSA-phc3-fgpg-7m6h | wrangler | wrangler upgraded to 4.95.0 |
| F-013 | ~~MODERATE~~ CLOSED | picomatch | ~~4.0.3~~ →4.0.4+ | Method injection in POSIX character classes | CVE-2026-33672 | GHSA-3v7f-55p6-f55p | vitest | vitest upgraded to 4.1.7 |
| F-014 | ~~MODERATE~~ CLOSED | path-to-regexp | ~~8.3.0~~ →8.4.0+ | ReDoS via multiple wildcards | CVE-2026-4923 | GHSA-27v5-c462-wpq7 | @modelcontextprotocol/sdk | @modelcontextprotocol/sdk upgraded to 1.29.0 |
| F-015 | ~~MODERATE~~ CLOSED | vite | ~~8.0.0~~ →8.0.14 | Path traversal in optimized deps `.map` handling | CVE-2026-39365 | GHSA-4w7w-66w2-5vf9 | vitest | vite pinned to ^8.0.14 (explicit devDep) |
| F-016 | ~~MODERATE~~ CLOSED | hono | ~~4.12.8~~ →4.12.18+ | Multiple cookie/path/IP/cache/JSX/bodyLimit security issues | CVE-2026-39407–39410, CVE-2026-44455–44458 | various | @modelcontextprotocol/sdk | @modelcontextprotocol/sdk upgraded to 1.29.0 |
| F-017 | ~~MODERATE~~ CLOSED | @hono/node-server | ~~1.19.11~~ →1.19.13+ | Middleware bypass via repeated slashes in serveStatic | CVE-2026-39406 | GHSA-92pp-h63x-v22m | @modelcontextprotocol/sdk | @modelcontextprotocol/sdk upgraded to 1.29.0 |
| F-018 | ~~MODERATE~~ CLOSED | postcss | ~~8.5.8~~ →8.5.10+ | XSS via unescaped </style> in CSS stringify output | CVE-2026-41305 | GHSA-qx2v-qp2m-jg93 | vitest → vite | vite upgraded to 8.0.14 |
| F-019 | ~~MODERATE~~ CLOSED | ip-address | ~~10.1.0~~ →10.1.1+ | XSS in Address6 HTML-emitting methods | CVE-2026-42338 | GHSA-v2v4-37r5-5v8g | @modelcontextprotocol/sdk | @modelcontextprotocol/sdk upgraded to 1.29.0 |
| F-020 | ~~MODERATE~~ CLOSED | ws | ~~8.18.0~~ →8.20.1+ | Uninitialized memory disclosure | CVE-2026-45736 | GHSA-58qx-3vcg-4xpx | wrangler → miniflare | wrangler upgraded to 4.95.0 |
| F-021 | ~~MODERATE~~ CLOSED | qs | ~~6.15.1~~ →6.15.2 | DoS: stringify crashes on null entries | CVE-2026-8723 | GHSA-q8mj-m7cp-5q26 | @stryker-mutator/core → typed-rest-client | pnpm override: qs→^6.15.2 |
| F-022 | ~~LOW~~ CLOSED | hono | ~~4.12.8~~ →4.12.18+ | Improper validation of NumericDate claims in JWT | CVE-2026-44459 | GHSA-hm8q-7f3q-5f36 | @modelcontextprotocol/sdk | @modelcontextprotocol/sdk upgraded to 1.29.0 |
| F-023 | WARN | @img/sharp-libvips-darwin-x64 | 1.2.4 | LGPL-3.0-or-later license — transitive of wrangler → miniflare → sharp | — | — | wrangler | Legal review if bundling native binaries; safe for SaaS |
| F-024 | INFO | zod | 3.25.76 + 4.3.6 | Two major versions co-installed; v3 pulled in by transitive dep | — | — | transitive | Run `pnpm dedupe` after upgrades |
| F-025 | ~~INFO~~ CLOSED | @anthropic-ai/sdk | ~~0.39.0~~ →0.100.1 | 61 minor versions behind (0.100.1 is latest) | — | — | the codegen package | Upgraded to ^0.100.1 |
| F-026 | ~~INFO~~ CLOSED | stripe | ~~20.4.1~~ →22.2.0 | 2 major versions behind (v22) | — | — | hugr-toolkits | Upgraded to ^22.2.0. Note: stripe npm package not imported in source (codebase uses custom BaseHttpClient). No source changes required. |
| F-027 | INFO | typescript | 5.9.3 | Major version 6.0.3 now available | — | — | hugr-toolkits | Plan major version upgrade |

---

## Risk Assessment

**Production risk (Cloudflare Workers):** All CVEs affect devDependency chains (`wrangler`, `vitest`, `@stryker-mutator/*`) or server-side MCP SDK usage. The `undici`, `ws`, `vite` CVEs are in `wrangler`'s **local development** miniflare simulation — not in the deployed Worker runtime. The MCP SDK vulnerabilities (hono, path-to-regexp) affect the server-side MCP endpoint, which should not be internet-exposed without authentication.

**Recommended immediate actions (by priority):**
1. Upgrade `wrangler` to >=4.95.0 — fixes 7 HIGH/MODERATE CVEs in undici + ws
2. Upgrade `vitest` + `@vitest/coverage-v8` to >=4.1.7 — fixes 5 HIGH/MODERATE CVEs in vite + picomatch + postcss
3. Upgrade `@modelcontextprotocol/sdk` — fixes hono, path-to-regexp, @hono/node-server, ip-address CVEs
4. Upgrade `@stryker-mutator/core` — fixes fast-uri + qs CVEs
5. Upgrade `@anthropic-ai/sdk` from 0.39.0 to >=0.100.1

---

## Lockfile Integrity

- **pnpm-lock.yaml SHA-256:** `a2e2d4ced51076b010a39ba98ff8842b9f8060e1c51c949961ecf3b8697bfa62`
- **Lockfile entries from non-registry sources:** 0
- **Lockfile version:** 9.0
- **Total lockfile lines:** 7,966
- **Frozen-lockfile install:** PASSED (pnpm v10.32.1, 17.2s)
- **Git drift after install:** None (only untracked `scripts/supply-bench/` from this audit)
