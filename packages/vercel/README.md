# @hugr/vercel

Vercel MCP toolkit — 40 tools covering deployments, domains, projects, logs, analytics.

## Tools provided (40)

| Tool | Description | Tier |
|---|---|---|
| `vercel_access_group_restructure_audit` | Audits access group membership and project assignments to support squad reo... | free |
| `vercel_access_permissions_audit` | Performs SOC 2 compliance audit and ghost user sweep across team access gro... | free |
| `vercel_artifact_storage_audit` | Audits Turborepo Remote Cache artifact storage costs by sampling artifact s... | free |
| `vercel_billing_analysis` | Retrieve billing charges, contract commitments, and team plan details in pa... | free |
| `vercel_billing_period_readiness` | Retrieves billing period readiness state for all marketplace installations,... | free |
| `vercel_broken_env_recovery_check` | Diagnoses a broken production environment variable by verifying the env var... | free |
| `vercel_build_cache_health` | Detects build-time regressions by comparing a deployment's build duration against the mean of recent builds. Does not measure Turborepo cache hit rates (not exposed by the Vercel API). | free |
| `vercel_canary_health_snapshot` | Provides an adaptive health snapshot for a project's canary/rolling release... | free |
| `vercel_canary_rollback_context` | Assembles the complete rollback package for aborting a canary release: acti... | free |
| `vercel_check_config_audit` | Audits CI/CD check configurations for a new project against a reference pro... | free |
| `vercel_check_gated_promotion` | Assess deployment readiness for production promotion by correlating deploym... | free |
| `vercel_connect_network_audit` | Audits all Vercel Connect private networks across a team, classifying each ... | free |
| `vercel_connect_network_provisioning_check` | Verifies a Vercel Connect private network provisioning event — detects name... | free |
| `vercel_deployment_action_debugger` | Debug failed marketplace deployment resource actions by correlating integra... | free |
| `vercel_deployment_failure_triage` | Triages a failing deployment in ERROR state by fetching deployment details,... | free |
| `vercel_domain_registrar_ops` | ADAPTIVE pre-action intelligence tool for domain registrar workflows. Acqui... | free |
| `vercel_drain_pipeline_audit` | Merges LogDrain and Drain inventories into a unified audit view, flagging s... | free |
| `vercel_edge_config_investigation` | Investigate the state of a Vercel Edge Config across three operational mode... | free |
| `vercel_feature_flag_deployment_state` | Correlates project-level feature flag configuration with live deployment ru... | free |
| `vercel_firewall_bypass_audit` | Audits firewall bypass entries cross-referenced against active blocking rul... | free |
| `vercel_firewall_incident_state` | Snapshots Vercel WAF attack mode status, active firewall configuration, byp... | free |
| `vercel_flag_stale_audit` | Scans all projects in a team to identify feature flags that exceed a config... | free |
| `vercel_installation_provision_check` | Verifies marketplace installation readiness and detects duplicate resources... | free |
| `vercel_integration_access_inventory` | Generates a unified third-party integration access inventory by correlating... | free |
| `vercel_log_drain_config_preflight` | Audits existing log drains and resolves the Datadog integration configurati... | free |
| `vercel_log_drain_health_check` | Diagnose a silent or misbehaving log drain by fetching its current status, ... | free |
| `vercel_member_access_lifecycle` | ADAPTIVE tool for vercel_platform_admin that verifies team membership and a... | free |
| `vercel_preview_alias_status` | Resolves the latest feature-branch deployment for a project and reports its... | free |
| `vercel_project_bootstrap_verify` | Verifies new Vercel project bootstrap completeness by correlating project c... | free |
| `vercel_redirect_collection_audit` | Full enumeration audit of bulk redirect collections — lists all configured ... | free |
| `vercel_redirect_deployment_verify` | Verifies bulk redirect deployment operations using a count-operate-verify p... | free |
| `vercel_route_config_inspector` | Inspect routing rules and redirect configurations for a Vercel project to d... | free |
| `vercel_route_exposure_audit` | Enumerates routes across multiple Vercel projects to identify publicly expo... | free |
| `vercel_sandbox_governance_reporter` | ADAPTIVE governance reporter for compute sandboxes — aggregates fleet-wide ... | free |
| `vercel_sandbox_incident_inspector` | Fleet-wide sandbox anomaly detection across three adaptive modes: hanging c... | free |
| `vercel_snapshot_restore_validator` | Attributes a sandbox restore failure to the capture vs restore stage using snapshot and sandbox status. Filesystem state and command history are reported for context but not factored into the attribution. | free |
| `vercel_ssl_cert_health` | ADAPTIVE SSL/TLS certificate health check for Vercel domains. Supports inci... | free |
| `vercel_sso_lockout_diagnosis` | Diagnoses SSO lockout root cause for a given team and user by inspecting te... | free |
| `vercel_vendor_offboard_precheck` | Maps all active dependencies (integration configuration, log drains, and ma... | free |
| `vercel_webhook_registration_check` | Diagnoses webhook delivery failures by checking registration state, event s... | free |

> Descriptions are truncated for readability. Consume `packages/vercel/dist/manifest.json` for the full schema (parameters, descriptions, required scopes).

## Install

Add to your MCP client configuration:

```json
{
  "mcpServers": {
    "hugr-vercel": {
      "url": "https://hugr-vercel.<cf-account>.workers.dev",
      "headers": { "Authorization": "Bearer <your-hugr-token>" }
    }
  }
}
```

## Configuration

**Credential model: BYOK (bring-your-own-key).** Vercel credentials are **not** worker
env vars — each caller sends their own credentials in per-request HTTP headers, and the worker
**fails closed** (`"Missing Vercel credentials"`) when a required header (`VERCEL-API-TOKEN`) is
absent. Nothing is stored on the worker.

| Header | How supplied | Required? | Purpose |
|---|---|---|---|
| `VERCEL-API-TOKEN` | per-request HTTP header (BYOK) | yes | Vercel access token. Vercel dashboard → Account Settings → Tokens. |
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
