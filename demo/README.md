# Demos — proving the composite tools work end-to-end

The flagship tools claim to fan out to several provider APIs and correlate them into
a verdict. This directory proves that claim is real, **without needing live provider
credentials**: each demo runs the *shipping handler* against a synthetic scenario
where the provider is a fixture returning data shaped exactly like the real API.

What this proves: the correlation/scoring/verdict logic runs end-to-end and produces
the advertised output. What it does **not** prove: that the verdict is correct against
live production data (that needs real BYOK credentials against a real account) — see
the honesty note below.

## Run

```bash
pnpm tsx demo/root-cause-demo.ts
```

Runs the real `rootCauseHandler` against an incident scenario (a deploy 15 min ago,
an error-rate spike from 2.1%→8.3%, elevated p99, error logs). Watch it correlate the
deploy to the spike, group the errors, and emit a `data_completeness` matrix.

## The stronger proof: the handlers' own test suites

Each flagship handler already has a suite that drives the *real* code with fixtures and
asserts the correlated verdict. These are the end-to-end proof, authored by whoever knows
the exact API shapes:

```bash
pnpm --dir packages/core          exec vitest run test/tools/rootCause.test.ts        # 51 tests
pnpm --dir packages/pagerduty     exec vitest run src/tools/tl_deployment_rca/handler.test.ts   # 6 tests
pnpm --dir packages/cloudflare    exec vitest run src/tools/tl_dlp_violation_triage/handler.test.ts  # 3 tests
```

All green (60 tests) as of this writing — the correlation, the MTTR-baseline scoring,
and the two-stage false-positive verdict all execute and assert their outputs.

## Honesty note

- The provider is a **fixture**, not a live API. This demonstrates the *logic*, not a
  live integration. A fixture-driven run cannot prove the verdict is correct on real
  production data — only that the code correlates the inputs it's given as designed.
- The `root-cause-demo.ts` run surfaced a real (cosmetic) bug: the `correlations`
  section prints a redundant `error_log error_log -0s before` label. Left visible on
  purpose — the demo is meant to show the tool as it actually is.
