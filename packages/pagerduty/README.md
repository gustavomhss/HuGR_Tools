# @hugr/pagerduty

PagerDuty MCP toolkit — 34 tools covering incidents, alerts, schedules, escalations.

## Tools provided (34)

| Tool | Description | Tier |
|---|---|---|
| `pd_agent_memory_hygiene` | Audits the PagerDuty SRE agent memory corpus for staleness and post-inciden... | free |
| `pd_alert_grouping_diagnosis` | Diagnose alert grouping configuration for a service experiencing an alert s... | free |
| `pd_automation_coverage_audit` | Account-wide audit of event routing automation coverage and incident workfl... | free |
| `pd_business_service_weekly_briefing` | Generates a weekly business service health briefing for engineering directo... | free |
| `pd_custom_field_schema_check` | Pre-creation conflict check for service custom field names and types agains... | free |
| `pd_deployment_rca` | Correlates change events and deployment activity with a PagerDuty incident ... | free |
| `pd_escalation_policy_audit` | Identifies services with stale escalation policy assignments after an org-r... | free |
| `pd_escalation_resolver` | Resolves the full escalation chain for an active incident by traversing the... | free |
| `pd_extension_health_diagnosis` | Diagnoses health issues for a specific PagerDuty service extension. Perform... | free |
| `pd_extension_setup_template` | Assembles a ready-to-use extension creation package for a new service by di... | free |
| `pd_inactive_license_hunter` | Identifies inactive PagerDuty license holders by cross-referencing license ... | free |
| `pd_incident_automation_triage` | Surfaces a service's runbook automation actions and incident-workflow definitions. Action matching is a service-name substring (falling back to all actions); it lists workflow definitions, not execution status, and does not branch on the mode input. | free |
| `pd_incident_context` | Assembles full incident context for active response across three modes: TRI... | free |
| `pd_incident_health_snapshot` | Real-time P1 health snapshot across status dashboards, impacted business se... | free |
| `pd_oncall_contact_resolver` | Resolves who is currently on-call for a given escalation policy in real-tim... | free |
| `pd_oncall_program_health_audit` | Account-wide audit of escalation policy coverage and engineer rotation burd... | free |
| `pd_orchestration_pipeline_inspector` | Inspects an event orchestration pipeline by fetching its metadata, global r... | free |
| `pd_performance_report` | Multi-dimensional incident performance analytics across services, teams, re... | free |
| `pd_related_incident_audit` | Surfaces ML-suggested related incidents and correlates log entry event-orde... | free |
| `pd_required_field_audit` | Audits all services in the account for missing required custom field values... | free |
| `pd_rotation_setup_validator` | Validates a team's on-call rotation setup across pre-write and post-write p... | free |
| `pd_ruleset_migration_planner` | Analyzes a service's current global ruleset event rules and existing servic... | free |
| `pd_schema_health_check` | Audits incident schema definitions — types, custom fields, and templates — ... | free |
| `pd_service_onboarding_readiness` | Assembles onboarding context for new service creation: lists all service cu... | free |
| `pd_service_topology_snapshot` | Maps the full business service to technical service dependency topology acr... | free |
| `pd_session_policy_evidence` | Retrieves the account-level session security configuration (timeouts, MFA e... | free |
| `pd_standards_compliance_report` | Generates a compliance report against PagerDuty operational standards for t... | free |
| `pd_status_post_ready` | Assembles a status page posting kit for status communications workflows. Re... | free |
| `pd_team_provisioning_readiness` | Pre-provisioning readiness check for new squad creation: verifies user exis... | free |
| `pd_team_roster_sync_check` | Audits team membership roster consistency across PagerDuty team members and... | free |
| `pd_user_offboarding_audit` | Produces a complete access inventory for a departing user — active sessions... | free |
| `pd_webhook_team_scope` | Pre-provisioning check for new team webhook onboarding. Resolves team ID by... | free |
| `pd_workflow_finder` | Surfaces the correct incident response workflow runbook when auto-remediati... | free |
| `pd_workflow_integration_setup` | Verifies workflow integration catalog availability, lists active connection... | free |

> Descriptions are truncated for readability. Consume `packages/pagerduty/dist/manifest.json` for the full schema (parameters, descriptions, required scopes).

## Install

Add to your MCP client configuration:

```json
{
  "mcpServers": {
    "hugr-pagerduty": {
      "url": "https://hugr-pagerduty.<cf-account>.workers.dev",
      "headers": { "Authorization": "Bearer <your-hugr-token>" }
    }
  }
}
```

## Configuration

**Credential model: BYOK (bring-your-own-key).** PagerDuty credentials are **not** worker
env vars — each caller sends their own credentials in per-request HTTP headers, and the worker
**fails closed** (`"Missing PagerDuty credentials"`) when a required header (`PAGERDUTY-API-TOKEN`) is
absent. Nothing is stored on the worker.

| Header | How supplied | Required? | Purpose |
|---|---|---|---|
| `PAGERDUTY-API-TOKEN` | per-request HTTP header (BYOK) | yes | PagerDuty REST API key. PagerDuty → Integrations → API Access Keys (sent as `Token token=`). |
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
