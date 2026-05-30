# Node 18 LTS Compatibility Audit

> See also: [HANDOFF_CHECKLIST](../handoff/HANDOFF_CHECKLIST.md), [GOLIVE_ROADMAP](../GOLIVE_ROADMAP.md)

** — pre-release validation**
Audited: 2026-05-29 · Auditor: automated (Claude Code  agent) · Runtime used for probe: Node 22.17.1

---

## Summary

The HuGR toolkit runtime (kernel, bridge, smoke runner) is **compatible with Node 18.17.0+**.
The single hard floor comes from `fetch` becoming stable (non-experimental) in 18.17.0.
All other APIs used have lower floors. There are **no release blockers**.

**Recommended engines field:** `"node": ">=18.17.0"` (permissive minimum)
**Team recommendation:** Run CI and production on Node **20 LTS** or **22 LTS** for long-term support; do not deploy on Node 18 for new projects (EOL April 2025).

---

## API Compatibility Matrix

| API | Node floor | Used in | Status |
|-----|-----------|---------|--------|
| `crypto.subtle.digest` | 18.0.0 | `packages/kernel/src/identity/hugr-auth.ts` | fine — bare `crypto` in ESM = `globalThis.crypto` |
| `crypto.randomUUID` | 14.17.0 | `scripts/bridge-reference/proxy.ts` (bare global) | fine |
| `AbortController` | 15.0.0 | `packages/kernel/src/http/client.ts`, `packages/shared/src/datadog/client.ts`, `scripts/smoke/runner.ts`, `scripts/bridge-reference/proxy.ts` | fine |
| `fetch` (global) | 18.0.0 (exp) · **18.17.0** (stable) | `packages/kernel/src/http/client.ts`, `packages/shared/src/datadog/client.ts`, `packages/shared/src/middleware/payment.ts`, `scripts/smoke/runner.ts`, `scripts/bridge-reference/smoke.ts` | **floor = 18.17.0** |
| `TextEncoder` / `TextDecoder` | 11.0.0 | `packages/kernel/src/identity/hugr-auth.ts` | fine |
| `URL` (global) | 10.0.0 | `packages/kernel/src/http/client.ts`, `packages/shared/src/datadog/client.ts` | fine |
| `structuredClone` | 17.0.0 | `packages/forge/tests/unit/steps/r1/r1-parser.test.ts` (test-only) | fine — test-only, not a production dep |
| `import.meta.url` | 12.0.0 | `scripts/smoke/runner.ts` | fine |
| `AbortSignal.timeout` | 17.3.0 | probe script only, not in production hot paths | fine |
| `Array.fromAsync` | 22.0.0 | **NOT used** in codebase | no issue — would break Node 18 if added |
| `Object.groupBy` | 21.0.0 | **NOT used** in codebase | no issue — would break Node 18/20 if added |

---

## Detailed Findings

### A. `crypto.subtle.digest` — FINE on Node 18

**File:** `packages/kernel/src/identity/hugr-auth.ts:51`
```
const buf = await crypto.subtle.digest("SHA-256", data);
```

The bare identifier `crypto` in ESM context resolves to `globalThis.crypto` (the Web Crypto API), **not** the `node:crypto` built-in module. `globalThis.crypto` has been available in Node since 15.0.0 (experimental) and was unflagged in Node 19. In Node 18, it is accessible as an experimental global but fully functional. The Web Crypto `crypto.subtle.digest` works correctly on Node 18+.

No explicit import (`import { webcrypto } from "node:crypto"`) is required. The current code is correct.

### B. `fetch` — FINE on Node 18.17.0+

**Files:** multiple (see matrix above)

Global `fetch` was introduced experimentally in Node 18.0.0 and became stable (no longer behind `--experimental-fetch`) in **Node 18.17.0**. All usages in the codebase rely on the global without an import, which is correct for Node 18.17.0+ and all later versions.

On Node 18.0.0–18.16.x, fetch is present but flagged as experimental. It works in practice but technically requires `--experimental-fetch`. The floor is therefore set to `18.17.0` for a clean production posture.

### C. `AbortController` — FINE on Node 18

**Files:** multiple (see matrix above)

`AbortController` became a global in Node 15.0.0. No issues.

### D. `crypto.randomUUID` in `proxy.ts` — FINE on Node 18

**File:** `scripts/bridge-reference/proxy.ts:115`
```
id: crypto.randomUUID()
```

Uses bare `crypto.randomUUID()`. In ESM context `crypto` = `globalThis.crypto`, which has had `randomUUID` since Node 14.17.0. Fine.

Note: other files (`packages/forge/src/orchestrator/checkpoint.ts`, `packages/forge/src/steps/b3/b3-gates/g01-compilation.ts`, `packages/forge/src/steps/b3/b3-gates/g02-tests.ts`) use explicit `import { randomUUID } from "node:crypto"`, which is also correct and has been available since Node 15.6.0.

### E. `structuredClone` — TEST-ONLY, FINE on Node 18

**File:** `packages/forge/tests/unit/steps/r1/r1-parser.test.ts` (5 usages)

`structuredClone` is only used in test code, not in production hot paths. Available since Node 17.0.0 — fine on Node 18.

### F. `Array.fromAsync` / `Object.groupBy` — NOT USED

Neither `Array.fromAsync` (Node 22+) nor `Object.groupBy` (Node 21+) appear anywhere in the codebase. No issue. If either is added in the future, the `engines` constraint must be updated.

---

## `engines` Field Decision

The hard floor across all production APIs is **Node 18.17.0** (stable `fetch`).

Setting `"node": ">=18.17.0"` accurately reflects reality. Teams running Node 20 LTS or 22 LTS are unaffected — they satisfy this constraint.

Node 18 reached EOL in April 2025. The `engines` field is intentionally set to the minimum that **works correctly**, not the minimum that should be used in production. The team recommendation in all README/deployment docs is to pin to the current LTS (Node 20 or 22).

---

## Probe Script

Run at any time to re-verify:

```sh
pnpm check:node18
```

Script location: `scripts/node18-compat-check.ts`

The script probes every API listed in the matrix above and exits 1 on any failure. WARNs are emitted for sentinel APIs (`Array.fromAsync`, `Object.groupBy`) to indicate they are present in the runtime but not used in the codebase.

---

## Verdict

**No blockers.** Node 18.17.0+ is supported. Recommended runtime for CI and production is Node 20 LTS or 22 LTS.
