# Cloudflare Tools — Endpoint Validation Report

Date: 2026-03-17
OpenAPI Spec: Cloudflare v4 (3.0.3), 1714 paths
Tools validated: 84

## Executive Summary

| Metric | Value |
|--------|-------|
| Total tools | 84 |
| Total unique endpoints | 257 |
| Endpoints valid (in spec) | 257 (100%) |
| Endpoints invalid | 0 |
| HTTP methods used | GET, POST |
| Total `as any` casts | 277 |
| Total handler LOC | 29,246 |

## Verdict

**PASS** — All 257 unique endpoints across 84 tools exist in the Cloudflare OpenAPI v4 spec.
HTTP methods: GET (majority) + POST (search/query endpoints like vectorize query). All read-only.

## Per-Tool Detail

| Tool | Endpoints | `as any` | LOC | Status |
|------|-----------|----------|-----|--------|
| tl_abuse_case_investigation | 4 | 4 | 207 | PASS |
| tl_access_architecture_landscape | 6 | 0 | 339 | PASS |
| tl_account_security_investigation | 4 | 4 | 338 | PASS |
| tl_address_map_audit | 5 | 1 | 426 | PASS |
| tl_ai_governance_audit | 5 | 6 | 387 | PASS |
| tl_alert_policy_audit | 5 | 5 | 473 | PASS |
| tl_api_endpoint_governance | 4 | 4 | 289 | PASS |
| tl_batch_intelligence_enrichment | 4 | 1 | 313 | PASS |
| tl_bgp_anomaly_investigation | 5 | 10 | 347 | PASS |
| tl_billing_cost_analysis | 4 | 4 | 252 | PASS |
| tl_bot_defense_tuning | 3 | 0 | 264 | PASS |
| tl_broadcast_diagnosis | 3 | 0 | 275 | PASS |
| tl_build_pipeline_investigation | 4 | 0 | 377 | PASS |
| tl_campaign_ioc_investigation | 5 | 7 | 505 | PASS |
| tl_client_side_threat_analysis | 4 | 4 | 327 | PASS |
| tl_cloud_onramp_discovery | 6 | 0 | 367 | PASS |
| tl_connectivity_investigation | 5 | 5 | 421 | PASS |
| tl_crawl_failure_diagnosis | 1 | 0 | 263 | PASS |
| tl_credential_leak_assessment | 3 | 0 | 320 | PASS |
| tl_credential_rotation_audit | 3 | 3 | 280 | PASS |
| tl_deployment_readiness_check | 7 | 15 | 500 | PASS |
| tl_device_posture_triage | 4 | 4 | 408 | PASS |
| tl_dex_baseline_assessment | 4 | 4 | 255 | PASS |
| tl_dlp_compliance_mapping | 4 | 4 | 344 | PASS |
| tl_dlp_violation_triage | 4 | 4 | 484 | PASS |
| tl_dns_incident_triage | 6 | 6 | 552 | PASS |
| tl_dns_migration_validation | 4 | 5 | 238 | PASS |
| tl_domain_portfolio_audit | 3 | 1 | 399 | PASS |
| tl_email_auth_remediation | 5 | 0 | 345 | PASS |
| tl_email_forwarding_verification | 7 | 7 | 602 | PASS |
| tl_embedding_readiness_check | 4 | 4 | 280 | PASS |
| tl_emergency_network_triage | 6 | 6 | 512 | PASS |
| tl_enrollment_investigation | 4 | 4 | 372 | PASS |
| tl_extraction_method_evaluation | 4 | 3 | 338 | PASS |
| tl_firewall_effectiveness_audit | 4 | 4 | 231 | PASS |
| tl_fleet_version_compliance | 4 | 4 | 356 | PASS |
| tl_gateway_operations_audit | 5 | 5 | 419 | PASS |
| tl_gateway_rule_audit | 3 | 3 | 373 | PASS |
| tl_hyperdrive_performance_audit | 4 | 0 | 319 | PASS |
| tl_identity_incident_triage | 6 | 1 | 409 | PASS |
| tl_image_variant_audit | 3 | 0 | 222 | PASS |
| tl_incident_triage | 5 | 5 | 370 | PASS |
| tl_interconnect_capacity_review | 6 | 0 | 326 | PASS |
| tl_livestream_readiness | 4 | 4 | 283 | PASS |
| tl_log_destination_readiness | 3 | 3 | 303 | PASS |
| tl_meeting_compliance_package | 4 | 4 | 263 | PASS |
| tl_meeting_incident_triage | 3 | 3 | 371 | PASS |
| tl_model_catalog_explorer | 2 | 2 | 176 | PASS |
| tl_monetization_health_check | 4 | 4 | 281 | PASS |
| tl_network_infrastructure_assessment | 4 | 4 | 356 | PASS |
| tl_onboarding_readiness_check | 4 | 4 | 184 | PASS |
| tl_org_migration_assessment | 5 | 5 | 372 | PASS |
| tl_page_speed_baseline | 4 | 0 | 313 | PASS |
| tl_pcap_traffic_investigation | 5 | 1 | 372 | PASS |
| tl_performance_regression_analysis | 5 | 0 | 326 | PASS |
| tl_phishing_takedown | 4 | 5 | 362 | PASS |
| tl_pipeline_infrastructure_survey | 7 | 9 | 570 | PASS |
| tl_platform_incident_triage | 6 | 6 | 381 | PASS |
| tl_pool_topology_audit | 4 | 4 | 343 | PASS |
| tl_prefix_onboarding_readiness | 4 | 0 | 324 | PASS |
| tl_provider_outage_diagnosis | 4 | 0 | 423 | PASS |
| tl_rag_deployment_monitor | 6 | 1 | 379 | PASS |
| tl_resource_catalog_review | 3 | 3 | 195 | PASS |
| tl_resource_sharing_audit | 4 | 4 | 299 | PASS |
| tl_rfi_scoping | 4 | 4 | 248 | PASS |
| tl_search_relevance_diagnosis | 5 | 5 | 414 | PASS |
| tl_security_posture_audit | 5 | 5 | 447 | PASS |
| tl_site_onboarding_assessment | 6 | 6 | 270 | PASS |
| tl_spectrum_proxy_audit | 4 | 4 | 317 | PASS |
| tl_sre_alert_investigation | 5 | 0 | 402 | PASS |
| tl_ssl_validation_diagnosis | 3 | 3 | 344 | PASS |
| tl_storage_usage_analysis | 3 | 0 | 535 | PASS |
| tl_strategic_security_report | 4 | 4 | 490 | PASS |
| tl_tenant_hostname_readiness | 4 | 0 | 302 | PASS |
| tl_threat_triage | 4 | 4 | 272 | PASS |
| tl_vector_index_audit | 4 | 4 | 304 | PASS |
| tl_waf_incident_triage | 4 | 1 | 291 | PASS |
| tl_waf_rule_investigation | 4 | 4 | 287 | PASS |
| tl_waiting_room_readiness | 4 | 1 | 314 | PASS |
| tl_web3_gateway_readiness | 4 | 4 | 339 | PASS |
| tl_weekly_threat_landscape | 6 | 6 | 388 | PASS |
| tl_worker_dependency_diagnosis | 4 | 0 | 345 | PASS |
| tl_zaraz_migration_readiness | 4 | 5 | 310 | PASS |
| tl_zone_readiness_check | 4 | 4 | 327 | PASS |

## Technical Debt

| Issue | Count | Severity | Action |
|-------|-------|----------|--------|
| `as any` casts | 277 | MEDIUM | Replace with typed responses from spec |
| `ctx.datadog.request()` | 84 tools | HIGH | Replace with CloudflareClient methods |
| codegen stubs (server.ts, errors.ts) | 4 files | HIGH | Replace with real package infrastructure |
| formatYAML returns JSON | 1 | LOW | Fix or rename |
| Budget params ignored | 2 | LOW | Wire to real getTokenBudget() |