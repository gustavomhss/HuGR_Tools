export const meta = {
  name: "vercel_deployment_failure_triage" as const,
  description: `Triages a failing Vercel deployment AND answers "did a deploy break production?" with full onset.
PULLS in parallel: Vercel deployments in the lookback (all states) + READY production history, Cloudflare edge 5xx on the production hosts, Datadog app errors; then for the failing deployment: detail, build log events and CI checks.
JOINS: production deploy go-live times × edge/app error onset (proximity and before/after error-rate ratio per deploy → ranked suspects); Datadog × Cloudflare agreement (app regression vs edge/origin issue); failing build × branch history (broken streak since last READY).
RETURNS: decision sentence with numbers, verdict (PROD_REGRESSION_FROM_DEPLOY / INFRA_INCIDENT_NOT_DEPLOY / BUILD_FAILURE_BLOCKING_RELEASE / BUILD_FAILURE_PREVIEW_ONLY / NO_FAILURE), build error class + first error line + fix, failed checks, ranked deploy candidates, rollback target, impact (errors since onset, degraded minutes, ongoing, hours broken, blocked commits), fingerprint + recurrence, explained confidence, SKILL block with conditional next actions (rollback command).
USE WHEN: a deploy failed, production errors spiked after a release, or before deciding to roll back.
DO NOT USE: for non-Vercel hosting, or for runtime function logs deep-dive (use logs tooling).
Vercel required; Cloudflare/Datadog optional (degraded without them).`,
};
