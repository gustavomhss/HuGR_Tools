# @hugr/sentry

Sentry MCP toolkit — 27 tools covering error tracking, issues, releases, performance.

## Tools provided (27)

| Tool | Description | Tier |
|---|---|---|
| `sentry_alert_noise_audit` | Correlates AlertRule and Incident data via client-side group-by to produce ... | free |
| `sentry_autofix_status_check` | Retrieve the current state of Sentry Seer's AI-powered Autofix analysis for... | free |
| `sentry_cron_checkin_diagnosis` | Diagnoses missed or failed Sentry cron monitor check-ins by retrieving moni... | free |
| `sentry_dashboard_template_audit` | Audits existing Sentry dashboards to extract template configurations — widg... | free |
| `sentry_deploy_regression_report` | Post-deploy regression report that correlates release metadata, deploy wind... | free |
| `sentry_detector_health_check` | Reports how many detectors are enabled across the org's projects and whether this detector's project is an outlier by that count. Does not evaluate this detector's firing history, event volume, or thresholds, so it cannot distinguish a false positive from a real regression. | free |
| `sentry_discover_query_validator` | Audit the organization's saved Discover query library for product analyst w... | free |
| `sentry_error_backlog_overview` | Lists P1 (high priority) and P2 (medium priority) unresolved issues for an ... | free |
| `sentry_external_link_governance` | Audits external tracker linkage between Sentry issues and third-party tools... | free |
| `sentry_identity_attribution_audit` | Audit member identity coverage across external integrations. Computes the c... | free |
| `sentry_incident_triage` | Lists active Sentry incidents for an organization, retrieves full detail fo... | free |
| `sentry_integration_health_inspector` | Inspects the health and authentication state of third-party integrations (e... | free |
| `sentry_issue_triage_and_forensics` | Drill into Sentry issues and events for rapid P1 triage and deep forensic a... | free |
| `sentry_latency_spike_investigation` | Locates the saved Discover queries and dashboard widgets relevant to a service during an incident. Does not fetch or compute any latency or error-rate metric values. | free |
| `sentry_member_access_profile` | Builds a complete security access profile for a flagged organization member... | free |
| `sentry_member_team_readiness` | Checks whether a specific org member can be immediately added to a target t... | free |
| `sentry_monitor_env_coverage` | Identifies which cron monitors lack coverage for a specified deployment env... | free |
| `sentry_postmortem_builder` | Reconstructs a structured postmortem timeline for a resolved Sentry inciden... | free |
| `sentry_pre_deploy_baseline_snapshot` | Captures a timestamped baseline of unresolved issues per project immediatel... | free |
| `sentry_prevent_security_context` | Surfaces security context for Sentry Prevent in two adaptive modes: (1) cri... | free |
| `sentry_prevent_weekly_audit` | Performs a batch org-wide sweep of Sentry Prevent repositories for the week... | free |
| `sentry_project_dsn_audit` | Identifies the project owning a compromised DSN key by parsing the DSN stri... | free |
| `sentry_release_regression_analysis` | Analyzes a Sentry release to compute the net regression delta — new issues ... | free |
| `sentry_replay_evidence_harvest` | Harvests session replay evidence for a customer-reported issue by searching... | free |
| `sentry_scim_provisioning_health` | Correlates SCIM v2 provisioned users and groups against native Sentry membe... | free |
| `sentry_team_environment_hygiene` | Audits all projects owned by a team for environment naming hygiene, surfaci... | free |
| `sentry_team_migration_verifier` | Supports a team split or re-org migration by providing both a pre-migration... | free |

> Descriptions are truncated for readability. Consume `packages/sentry/dist/manifest.json` for the full schema (parameters, descriptions, required scopes).

## Install

Add to your MCP client configuration:

```json
{
  "mcpServers": {
    "hugr-sentry": {
      "url": "https://hugr-sentry.<cf-account>.workers.dev",
      "headers": { "Authorization": "Bearer <your-hugr-token>" }
    }
  }
}
```

## Configuration

**Credential model: BYOK (bring-your-own-key).** Sentry credentials are **not** worker
env vars — each caller sends their own credentials in per-request HTTP headers, and the worker
**fails closed** (`"Missing Sentry credentials"`) when a required header (`SENTRY-AUTH-TOKEN`) is
absent. Nothing is stored on the worker.

| Header | How supplied | Required? | Purpose |
|---|---|---|---|
| `SENTRY-AUTH-TOKEN` | per-request HTTP header (BYOK) | yes | Sentry auth token. Sentry → Settings → Auth Tokens. |
| `HUGR_DEV_MODE` | worker env | no | Set to `"true"` to bypass HuGR auth for local development only. |

## Premium tools

All tools in this package are available to free-tier callers.

## Development

- `pnpm test` — run unit tests
- `pnpm typecheck` — TypeScript type check
- `pnpm dev` — `wrangler dev` local server

## Reference

- Credential model: [`docs/secrets/CREDENTIALS.md`](../../docs/secrets/CREDENTIALS.md)
- Architecture: [`docs/architecture/ADR-001-modular-monolith.md`](../../docs/architecture/ADR-001-modular-monolith.md)
- Kernel spec: [`docs/architecture/KERNEL_SPEC.md`](../../docs/architecture/KERNEL_SPEC.md)
- Deployment: [`docs/DEPLOYMENT.md`](../../docs/DEPLOYMENT.md)
