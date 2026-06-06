# @hugr/cloudflare

Cloudflare MCP toolkit — 84 tools spanning WAF, DNS, Workers, Zero Trust, CASB, and analytics.

## Tools provided (84)

| Tool | Description | Tier |
|---|---|---|
| `cf_abuse_case_investigation` | Investigates a Cloudflare abuse report by retrieving case details, email th... | premium |
| `cf_access_architecture_landscape` | Maps the full Zero Trust Access configuration landscape: apps, IdPs, polici... | premium |
| `cf_account_security_investigation` | Investigates account-level security events by correlating audit logs, API t... | premium |
| `cf_address_map_audit` | Audits Cloudflare Address Maps for prefix inventory reconciliation, members... | premium |
| `cf_ai_governance_audit` | Audits MCP portal configurations, server bindings, and optionally traces un... | premium |
| `cf_alert_policy_audit` | Audits notification policies, delivery destinations, and alert history acro... | free |
| `cf_api_endpoint_governance` | Assesses API endpoint governance: shadow API classification review or schem... | free |
| `cf_batch_intelligence_enrichment` | Enriches batches of IP/domain IOCs via threat intel APIs or analyzes brand ... | premium |
| `cf_bgp_anomaly_investigation` | Investigates BGP routing anomalies for an ASN: route leaks, hijacks, peer c... | free |
| `cf_billing_cost_analysis` | Analyzes Cloudflare billing: subscriptions, rate plans, and pay-as-you-go u... | free |
| `cf_bot_defense_tuning` | Retrieves bot management config, WAF bot rules, and Turnstile widget settin... | free |
| `cf_broadcast_diagnosis` | Diagnoses a failing Cloudflare Stream live input by retrieving config, conn... | premium |
| `cf_build_pipeline_investigation` | Investigates Cloudflare Pages build failures by analyzing recent builds, de... | premium |
| `cf_campaign_ioc_investigation` | Investigates a Cloudforce One threat campaign event, extracting and enrichi... | premium |
| `cf_client_side_threat_analysis` | Analyzes a suspicious client-side script detected by PageShield: script det... | premium |
| `cf_cloud_onramp_discovery` | Discovers Magic Cloud Networking resources: cloud providers, VPCs, and setu... | premium |
| `cf_connectivity_investigation` | Investigates WARP connectivity issues: latency degradation analysis or mass... | free |
| `cf_crawl_failure_diagnosis` | Diagnoses web crawl failures by comparing failed vs successful job configur... | premium |
| `cf_credential_leak_assessment` | Assesses leaked credential exposure for a zone: detections, token validatio... | free |
| `cf_credential_rotation_audit` | Audits credential/deploy-token usage across build configs, secret stores, a... | premium |
| `cf_deployment_readiness_check` | Validates Worker/Pages deployment readiness: KV/D1/R2/Secrets bindings, Dur... | premium |
| `cf_device_posture_triage` | Triages a device posture rule failure: fetches rule config, identifies affe... | premium |
| `cf_dex_baseline_assessment` | Assesses Digital Experience (DEX) test infrastructure readiness: test inven... | premium |
| `cf_dlp_compliance_mapping` | Maps DLP profiles and entries to regulatory compliance requirements and ide... | premium |
| `cf_dlp_violation_triage` | Triages a DLP violation alert: retrieves profile/entry details, identifies ... | premium |
| `cf_dns_incident_triage` | Triages DNS incidents: resolution failures, sync failures, or degradation b... | free |
| `cf_dns_migration_validation` | Validates DNS migration readiness: record inventory, DNSSEC status, and con... | free |
| `cf_domain_portfolio_audit` | Audits domain portfolio: in-progress transfers with deadline tracking or qu... | free |
| `cf_email_auth_remediation` | Diagnoses email authentication failures by analyzing SPF, DKIM, and DMARC D... | free |
| `cf_email_forwarding_verification` | Verifies email routing rules against expected forwarding mappings and check... | free |
| `cf_embedding_readiness_check` | Validates Vectorize index readiness: compatible AI models, index stats, and... | free |
| `cf_emergency_network_triage` | Emergency triage for Magic Transit/WAN: tunnel failures, DDoS false positiv... | premium |
| `cf_enrollment_investigation` | Investigates WARP device enrollments: registration details, enrollment wind... | premium |
| `cf_extraction_method_evaluation` | Evaluates Browser Rendering extraction methods (markdown, text, screenshot,... | premium |
| `cf_firewall_effectiveness_audit` | Audits a DNS Firewall cluster: configuration, cache settings, upstream heal... | premium |
| `cf_fleet_version_compliance` | Checks WARP fleet version compliance against a minimum version and generate... | premium |
| `cf_gateway_operations_audit` | Audits AI Gateway operations: cost spike analysis with log inspection or ev... | premium |
| `cf_gateway_rule_audit` | Audits Zero Trust Gateway DNS/HTTP/network rules and associated lists for p... | premium |
| `cf_hyperdrive_performance_audit` | Audits Hyperdrive connection pool configuration and compares latency agains... | premium |
| `cf_identity_incident_triage` | Triages identity infrastructure incidents: SSO outages, token expirations, ... | premium |
| `cf_image_variant_audit` | Audits Cloudflare Images variant inventory, detects naming conflicts, and v... | free |
| `cf_incident_triage` | Triages load balancer incidents: pool failovers with health check analysis ... | premium |
| `cf_interconnect_capacity_review` | Reviews CNI interconnect capacity: slot availability, utilization, and expa... | premium |
| `cf_livestream_readiness` | Assesses RealtimeKit livestream readiness: app config, presets, webhooks, a... | premium |
| `cf_log_destination_readiness` | Validates Logpush destination readiness: dataset support, existing job conf... | premium |
| `cf_meeting_compliance_package` | Assembles a compliance package for a RealtimeKit meeting session: participa... | premium |
| `cf_meeting_incident_triage` | Triages active meeting disconnections: participant status, session diagnost... | premium |
| `cf_model_catalog_explorer` | Searches and lists Workers AI models with filtering by task type, author, a... | free |
| `cf_monetization_health_check` | Checks account monetization health: billing standing, zone eligibility, and... | premium |
| `cf_network_infrastructure_assessment` | Assesses network infrastructure: branch onboarding readiness or tunnel fail... | premium |
| `cf_onboarding_readiness_check` | Assesses IAM configuration readiness: roles, permission groups, resource gr... | free |
| `cf_org_migration_assessment` | Assesses organization migration readiness: entitlements, members, zone inve... | premium |
| `cf_page_speed_baseline` | Establishes page speed baselines: Observatory test availability, RUM config... | free |
| `cf_pcap_traffic_investigation` | Investigates Magic Transit traffic using GRE tunnel inventory, site connect... | premium |
| `cf_performance_regression_analysis` | Analyzes performance regressions: Observatory speed tests, cache analytics,... | premium |
| `cf_phishing_takedown` | Investigates a brand protection alert for phishing takedown: domain intel, ... | premium |
| `cf_pipeline_infrastructure_survey` | Surveys pipeline infrastructure primitives: Queues, Pipelines, R2 buckets, ... | premium |
| `cf_platform_incident_triage` | Triages platform primitive incidents: Queue DLQ overflow, D1 latency spikes... | premium |
| `cf_pool_topology_audit` | Audits load balancer pool topology: origin health, pool configuration, heal... | premium |
| `cf_prefix_onboarding_readiness` | Validates BYOIP prefix onboarding: CIDR conflict detection, available servi... | premium |
| `cf_provider_outage_diagnosis` | Diagnoses AI provider outages via AI Gateway: error rate analysis, log samp... | premium |
| `cf_rag_deployment_monitor` | Monitors an AiSearch RAG deployment: instance config, indexing jobs, source... | premium |
| `cf_resource_catalog_review` | Reviews resource library catalog: application inventory with staleness clas... | free |
| `cf_resource_sharing_audit` | Audits cross-account resource shares: inventory, recipient access, and orga... | premium |
| `cf_rfi_scoping` | Scopes a Cloudforce One Request for Information (RFI) by checking existing ... | premium |
| `cf_search_relevance_diagnosis` | Diagnoses search relevance issues: AiSearch vs Vectorize result comparison ... | premium |
| `cf_security_posture_audit` | Audits security posture across zones: TLS certificate expiration tracking o... | premium |
| `cf_site_onboarding_assessment` | Assesses Magic WAN site onboarding readiness: existing site inventory, inte... | free |
| `cf_spectrum_proxy_audit` | Audits Spectrum proxy readiness: port conflict detection, protocol validati... | premium |
| `cf_sre_alert_investigation` | Investigates a firing SRE alert: policy config, delivery history, zone heal... | premium |
| `cf_ssl_validation_diagnosis` | Diagnoses SSL certificate validation failures for custom hostnames: DCV sta... | free |
| `cf_storage_usage_analysis` | Analyzes Cloudflare Stream video storage usage: inventory, storage breakdow... | premium |
| `cf_strategic_security_report` | Generates strategic security reports: CISO attack surface briefing or quart... | premium |
| `cf_tenant_hostname_readiness` | Checks SaaS tenant custom hostname readiness: conflict detection, SSL provi... | premium |
| `cf_threat_triage` | Triages a suspicious email: message analysis, URL scanning, and sender doma... | premium |
| `cf_vector_index_audit` | Audits all Vectorize indexes in an account: configuration, dimension analys... | free |
| `cf_waf_incident_triage` | Emergency WAF triage: collects all rulesets, custom rules, managed rules, a... | premium |
| `cf_waf_rule_investigation` | Investigates managed WAF rule groups and individual rule configurations for... | free |
| `cf_waiting_room_readiness` | Validates Waiting Room readiness: configuration audit, scheduling conflict ... | free |
| `cf_web3_gateway_readiness` | Assesses Web3 IPFS gateway hostname readiness: DNS conflicts, existing gate... | premium |
| `cf_weekly_threat_landscape` | Generates a weekly threat landscape report: DDoS trends, top attacked targe... | premium |
| `cf_worker_dependency_diagnosis` | Diagnoses a failing Worker script: error analytics, binding dependencies, d... | free |
| `cf_zaraz_migration_readiness` | Assesses Zaraz tag migration readiness: current config, history, consent st... | premium |
| `cf_zone_readiness_check` | Validates zone onboarding readiness: activation status, SSL mode, required ... | free |

## Install

Add to your MCP client configuration:

```json
{
  "mcpServers": {
    "hugr-cloudflare": {
      "url": "https://hugr-cloudflare.<cf-account>.workers.dev",
      "headers": { "Authorization": "Bearer <your-hugr-token>" }
    }
  }
}
```

Or consume `packages/cloudflare/dist/manifest.json` to introspect tools programmatically.

## Configuration

**Credential model: BYOK (bring-your-own-key).** The Cloudflare API token is **not** a worker
env var — each caller sends their own token in the per-request `CF-API-TOKEN` HTTP header, and
the worker fails closed (`"Missing Cloudflare credentials"`) when it is absent. Nothing is
stored on the worker.

| Setting | How supplied | Required? | Purpose |
|---|---|---|---|
| `CF-API-TOKEN` | **per-request HTTP header (BYOK)** | yes | Cloudflare API token with read permissions. Obtain from Cloudflare dashboard > My Profile > API Tokens. |
| `HUGR_DEV_MODE` | worker env | no | Set to `"true"` to bypass HuGR auth for local development only. |

## Premium tools

Tools marked **premium** require a paid HuGR plan (pro / team / enterprise):

- `cf_abuse_case_investigation`
- `cf_access_architecture_landscape`
- `cf_account_security_investigation`
- `cf_address_map_audit`
- `cf_ai_governance_audit`
- `cf_batch_intelligence_enrichment`
- `cf_broadcast_diagnosis`
- `cf_build_pipeline_investigation`
- `cf_campaign_ioc_investigation`
- `cf_client_side_threat_analysis`
- `cf_cloud_onramp_discovery`
- `cf_crawl_failure_diagnosis`
- `cf_credential_rotation_audit`
- `cf_deployment_readiness_check`
- `cf_device_posture_triage`
- `cf_dex_baseline_assessment`
- `cf_dlp_compliance_mapping`
- `cf_dlp_violation_triage`
- `cf_emergency_network_triage`
- `cf_enrollment_investigation`
- `cf_extraction_method_evaluation`
- `cf_firewall_effectiveness_audit`
- `cf_fleet_version_compliance`
- `cf_gateway_operations_audit`
- `cf_gateway_rule_audit`
- `cf_hyperdrive_performance_audit`
- `cf_identity_incident_triage`
- `cf_incident_triage`
- `cf_interconnect_capacity_review`
- `cf_livestream_readiness`
- `cf_log_destination_readiness`
- `cf_meeting_compliance_package`
- `cf_meeting_incident_triage`
- `cf_monetization_health_check`
- `cf_network_infrastructure_assessment`
- `cf_org_migration_assessment`
- `cf_pcap_traffic_investigation`
- `cf_performance_regression_analysis`
- `cf_phishing_takedown`
- `cf_pipeline_infrastructure_survey`
- `cf_platform_incident_triage`
- `cf_pool_topology_audit`
- `cf_prefix_onboarding_readiness`
- `cf_provider_outage_diagnosis`
- `cf_rag_deployment_monitor`
- `cf_resource_sharing_audit`
- `cf_rfi_scoping`
- `cf_search_relevance_diagnosis`
- `cf_security_posture_audit`
- `cf_spectrum_proxy_audit`
- `cf_sre_alert_investigation`
- `cf_storage_usage_analysis`
- `cf_strategic_security_report`
- `cf_tenant_hostname_readiness`
- `cf_threat_triage`
- `cf_waf_incident_triage`
- `cf_web3_gateway_readiness`
- `cf_weekly_threat_landscape`
- `cf_zaraz_migration_readiness`

## Development

- `pnpm test` — 177 tests
- `pnpm typecheck` — TypeScript type check
- `pnpm dev` — `wrangler dev` local server

## Reference

- Architecture: `docs/architecture/ADR-001-modular-monolith.md`
- Kernel spec: `docs/architecture/KERNEL_SPEC.md`
- Deployment: `docs/DEPLOYMENT.md`
