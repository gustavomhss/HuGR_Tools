# @hugr/supabase

Supabase MCP toolkit — 35 tools covering projects, databases, auth (GoTrue), edge functions.

## Tools provided (35)

| Tool | Description | Tier |
|---|---|---|
| `supabase_access_posture_snapshot` | Returns a unified security posture snapshot for a Supabase project by corre... | free |
| `supabase_advisor_brief` | Merges performance and security advisor recommendations for a Supabase proj... | free |
| `supabase_api_key_inspector` | Retrieves all API keys for a Supabase project, showing key type (anon, serv... | free |
| `supabase_async_run_tracker` | Locates, monitors, and analyzes async ActionRun operations — restores, Post... | free |
| `supabase_auth_compliance_sweep` | Collects structured compliance evidence across all auth configuration entit... | free |
| `supabase_auth_config_drift_check` | Runs the standard post-deploy auth verification checklist: first confirms t... | free |
| `supabase_connection_pool_diagnostics` | Diagnose connection pool exhaustion for a Supabase project by correlating p... | free |
| `supabase_edge_deploy_readiness` | ADAPTIVE pre-deploy validation gate for Supabase Edge Functions. Validates ... | free |
| `supabase_fleet_cost_audit` | Enumerates all organizations and their projects to build a fleet-wide cost ... | free |
| `supabase_fleet_db_audit` | Audits backup health and disk provisioning across all Supabase projects in ... | free |
| `supabase_incident_triage` | URGENT ADAPTIVE observability tool for SRE on-call that correlates Supabase... | free |
| `supabase_jit_access_lifecycle` | Read-only identity-to-access correlation tool for P1-incident JIT database ... | free |
| `supabase_jit_access_review` | Correlates JIT database access grants with user identities to produce a gra... | free |
| `supabase_jwt_rotation_scope` | Assesses the blast radius of a JWT signing key rotation by checking PostgRE... | free |
| `supabase_jwt_signing_key_audit` | Supports both planned quarterly and emergency JWT signing key rotation work... | free |
| `supabase_network_threat_view` | Correlates active IP-level network bans and CIDR-based network restriction ... | free |
| `supabase_oauth_chain_investigation` | Forensic 4-entity OAuth chain analysis correlating AuthUser identity, OAuth... | free |
| `supabase_oauth_provider_setup` | Inspects the current AuthConfig to surface all enabled OAuth providers and ... | free |
| `supabase_oidc_provider_migration` | Supports the migration of an enterprise customer from a CustomOAuthProvider... | free |
| `supabase_pgsodium_encryption_audit` | Audits pgsodium transparent column-level encryption configuration and Postg... | free |
| `supabase_pitr_restore_readiness` | Validates PITR restore feasibility for a Supabase project by correlating ba... | free |
| `supabase_project_endpoint_routing` | Inspects and audits project endpoint routing configuration, including custo... | free |
| `supabase_project_readiness_check` | Validates pre-conditions and polls provisioning status for new projects and... | free |
| `supabase_replica_scale_readiness` | Assesses read replica scale-up prerequisites for a Supabase project by corr... | free |
| `supabase_schema_deploy_gate` | Pre-deploy safety gate that correlates pending schema migrations with datab... | free |
| `supabase_secret_inventory` | Lists all secrets for a project with optional name filtering. Provides a co... | free |
| `supabase_service_config_read` | Fetches PostgREST and Realtime service configurations in parallel for a Sup... | free |
| `supabase_session_compromise_assessment` | URGENT first-pass triage tool for security incident responders to assess se... | free |
| `supabase_ssl_policy_check` | Retrieves the current SSL enforcement configuration for a project, confirmi... | free |
| `supabase_sso_provider_status` | Serves two SSO provider workflows for enterprise customers: in onboarding m... | free |
| `supabase_storage_compliance_snapshot` | Delivers a compliance snapshot of the Supabase Storage service configuratio... | free |
| `supabase_tpa_decommission_safety_check` | Safety-critical pre-decommission validation tool for tpa_migration_engineer... | free |
| `supabase_tpa_setup_verification` | Supports setup validation for two types of external auth provider integrati... | free |
| `supabase_user_mfa_profile` | Retrieves user MFA enrollment status and factor details for individual inve... | free |
| `supabase_user_profile_lookup` | Retrieve the complete account profile of a Supabase Auth user by their user... | free |

> Descriptions are truncated for readability. Consume `packages/supabase/dist/manifest.json` for the full schema (parameters, descriptions, required scopes).

## Install

Add to your MCP client configuration:

```json
{
  "mcpServers": {
    "hugr-supabase": {
      "url": "https://hugr-supabase.<cf-account>.workers.dev",
      "headers": { "Authorization": "Bearer <your-hugr-token>" }
    }
  }
}
```

## Configuration

**Credential model: BYOK (bring-your-own-key).** Supabase credentials are **not** worker
env vars — each caller sends their own credentials in per-request HTTP headers, and the worker
**fails closed** (`"Missing Supabase credentials"`) when a required header (`SUPABASE-ACCESS-TOKEN`) is
absent. Nothing is stored on the worker.

| Header | How supplied | Required? | Purpose |
|---|---|---|---|
| `SUPABASE-ACCESS-TOKEN` | per-request HTTP header (BYOK) | yes | Supabase management access token (PAT). Supabase dashboard → Account → Access Tokens. |
| `SUPABASE-PROJECT-REF` | per-request HTTP header (BYOK) | no | Project ref — only needed by the GoTrue Admin auth tools. |
| `SUPABASE-SERVICE-ROLE-KEY` | per-request HTTP header (BYOK) | no | Service-role key — only needed by the GoTrue Admin auth tools. |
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
