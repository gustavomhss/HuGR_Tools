# incident — shared kit for incident-grade (composite) tools

Used by the Stripe and Vercel incident tools (`stripe_cancellation_spike_analysis`, `stripe_dispute_portfolio_review`,
`stripe_ops_charge_refund_resolver`, `stripe_webhook_delivery_lag_vs_edge`, `vercel_deployment_failure_triage`).
Import from `@hugr-datadog/shared/incident` (tests: `@hugr-datadog/shared/incident/testing`).

| Module | What it does |
|---|---|
| `stats.ts` | bucketing, baseline mean/std (Poisson floor), z-score onset detection, Pearson, best lag, overlap/lift |
| `join.ts` | cross-system join (business series × infra series): overlap share, lift, r, best lag, episodes; robust (median/MAD) flags |
| `fingerprint.ts`, `memory.ts` | quantized incident fingerprints + recurrence memory (`recallAndRemember`) |
| `sources.ts` | `runSources`: `Promise.allSettled` fan-out; required source down ⇒ fatal, optional ⇒ `data_gaps` (errors sanitized) |
| `confidence.ts` | explainable confidence: weighted components × 0.8 per missing optional source |
| `skill.ts` | `withSkill`: intent / how_to_read / next_actions (with `when`, `triggered`, priority) / caveats |
| `edge-client.ts`, `app-client.ts`, `signals.ts` | Cloudflare GraphQL edge analytics and Datadog metric/log timelines → bucket-aligned `InfraSignal`s (kernel `BaseHttpClient`, read-only) |
| `bridge.ts` | `ToolContext` → analysis context; `toToolResult` → repo `ToolResult` (`content` + `<structured>` JSON, triggered actions as `hints`) |

Credentials are BYOK request headers surfaced by `hugrAuthIdentity({ providerHeaders })` in
`user.extras.providerHeaders`: `CF-API-TOKEN`, `DD-API-KEY`, `DD-APPLICATION-KEY`, `DD-SITE`. There is no env fallback;
missing/invalid optional credentials degrade the tool (lower confidence, listed in `data_gaps`).
