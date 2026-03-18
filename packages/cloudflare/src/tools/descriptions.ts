// Tool descriptions — drives tool selection by LLM.
// Each description follows the gold standard pattern:
//   - What it does (1-2 lines)
//   - USE this tool when (bullet list)
//   - DO NOT USE when (bullet list)
//   - TRIGGER PATTERNS (comma-separated keywords)

import type { ToolName } from "../schemas/index.js";

export const TOOL_DESCRIPTIONS: Record<ToolName, string> = {
  cf_abuse_case_investigation: `Investigates a Cloudflare abuse report by retrieving case details, email thread, and mitigation history.

USE this tool when:
- An abuse report needs case review and resolution tracking
- Investigating Trust & Safety complaints against hosted content

DO NOT USE when:
- Reporting new abuse (this tool reads existing reports, not creates them)

TRIGGER PATTERNS: "abuse report", "trust and safety", "abuse case", "complaint investigation"`,

  cf_access_architecture_landscape: `Maps the full Zero Trust Access configuration landscape: apps, IdPs, policies, and zone bindings.

USE this tool when:
- Auditing Zero Trust Access application and IdP configurations
- Planning IdP migration and assessing application impact
- Reviewing Access architecture for onboarding or compliance

DO NOT USE when:
- Managing Gateway DNS/HTTP policies (use cf_gateway_rule_audit)
- Investigating device posture issues (use cf_device_posture_triage)

TRIGGER PATTERNS: "Zero Trust", "Access apps", "IdP migration", "access architecture", "SSO landscape"`,

  cf_account_security_investigation: `Investigates account-level security events by correlating audit logs, API tokens, and member activity within a time window.

USE this tool when:
- Responding to a SIEM alert about suspicious account activity
- Investigating potentially compromised API tokens
- Auditing account member actions during a security event

DO NOT USE when:
- Investigating zone-level WAF or DDoS events (use cf_waf_incident_triage)

TRIGGER PATTERNS: "account compromise", "audit log", "API token leak", "suspicious activity", "security investigation"`,

  cf_address_map_audit: `Audits Cloudflare Address Maps for prefix inventory reconciliation, membership gaps, and configuration drift.

USE this tool when:
- Validating BYOIP address map assignments and membership
- Auditing prefix-to-zone/account bindings for correctness

DO NOT USE when:
- Onboarding new BYOIP prefixes (use cf_prefix_onboarding_readiness)

TRIGGER PATTERNS: "address map", "IP address mapping", "prefix audit", "BYOIP membership"`,

  cf_ai_governance_audit: `Audits MCP portal configurations, server bindings, and optionally traces unauthorized changes via audit logs.

USE this tool when:
- Reviewing AI agent access controls and MCP portal configurations
- Detecting configuration drift in MCP server bindings
- Auditing unauthorized MCP changes with attribution timeline

DO NOT USE when:
- Managing AI Gateway cost or quality (use cf_gateway_operations_audit)

TRIGGER PATTERNS: "MCP portal", "AI governance", "MCP audit", "AI agent access", "MCP server drift"`,

  cf_alert_policy_audit: `Audits notification policies, delivery destinations, and alert history across accounts to detect silent failures and coverage gaps.

USE this tool when:
- Verifying alert policies cover critical event types
- Detecting broken webhook/PagerDuty destinations
- Auditing alerting coverage across multiple accounts

DO NOT USE when:
- Investigating a specific firing alert (use cf_sre_alert_investigation)

TRIGGER PATTERNS: "alert policy", "notification audit", "alert coverage", "silent failure", "PagerDuty webhook"`,

  cf_api_endpoint_governance: `Assesses API endpoint governance: shadow API classification review or schema enforcement rollout planning.

USE this tool when:
- Reviewing discovered shadow APIs for classification
- Planning OpenAPI schema validation enforcement rollout
- Auditing API Shield endpoint coverage

DO NOT USE when:
- Investigating WAF rule blocks on API traffic (use cf_waf_rule_investigation)

TRIGGER PATTERNS: "shadow API", "API Shield", "schema enforcement", "API governance", "API endpoint discovery"`,

  cf_batch_intelligence_enrichment: `Enriches batches of IP/domain IOCs via threat intel APIs or analyzes brand protection alerts for false positive patterns.

USE this tool when:
- Enriching a list of IPs/domains from a SIEM export
- Reviewing brand protection alerts for false positive trends

DO NOT USE when:
- Investigating a single phishing domain (use cf_phishing_takedown)
- Investigating a specific threat campaign (use cf_campaign_ioc_investigation)

TRIGGER PATTERNS: "IOC enrichment", "batch intelligence", "brand monitoring", "threat indicators", "IP reputation"`,

  cf_bgp_anomaly_investigation: `Investigates BGP routing anomalies for an ASN: route leaks, hijacks, peer changes, and prefix impact.

USE this tool when:
- Investigating BGP route leak or hijack alerts
- Assessing transit provider routing stability
- Checking if org prefixes are affected by BGP anomalies

DO NOT USE when:
- Investigating Magic Transit tunnel failures (use cf_emergency_network_triage)

TRIGGER PATTERNS: "BGP anomaly", "route leak", "route hijack", "ASN investigation", "BGP routing"`,

  cf_billing_cost_analysis: `Analyzes Cloudflare billing: subscriptions, rate plans, and pay-as-you-go usage for cost optimization.

USE this tool when:
- Reviewing account billing and subscription costs
- Analyzing pay-as-you-go usage patterns
- Preparing cost optimization recommendations

DO NOT USE when:
- Checking AI Gateway cost spikes (use cf_gateway_operations_audit)

TRIGGER PATTERNS: "billing", "cost analysis", "subscription", "usage costs", "rate plan"`,

  cf_bot_defense_tuning: `Retrieves bot management config, WAF bot rules, and Turnstile widget settings for tuning recommendations.

USE this tool when:
- Tuning bot management score thresholds
- Reviewing Turnstile widget configuration
- Auditing bot defense rule coverage

DO NOT USE when:
- Investigating active WAF attacks (use cf_waf_incident_triage)

TRIGGER PATTERNS: "bot management", "Turnstile", "bot defense", "bot score", "bot tuning"`,

  cf_broadcast_diagnosis: `Diagnoses a failing Cloudflare Stream live input by retrieving config, connection status, and associated video details.

USE this tool when:
- A live stream broadcast is failing or degraded
- Investigating live input connection or encoding issues

DO NOT USE when:
- Planning a new livestream event (use cf_livestream_readiness)

TRIGGER PATTERNS: "live stream", "broadcast failure", "Stream diagnosis", "live input", "RTMP issue"`,

  cf_build_pipeline_investigation: `Investigates Cloudflare Pages build failures by analyzing recent builds, deployment configs, and failure patterns.

USE this tool when:
- Pages project builds are failing repeatedly
- Comparing successful vs failed build configurations
- Identifying build failure root causes

DO NOT USE when:
- Checking Worker deployment bindings (use cf_deployment_readiness_check)

TRIGGER PATTERNS: "Pages build", "build failure", "deploy failed", "build pipeline", "Pages project"`,

  cf_campaign_ioc_investigation: `Investigates a Cloudforce One threat campaign event, extracting and enriching IOCs with intel context.

USE this tool when:
- Drilling into a specific threat campaign from Cloudforce One
- Extracting and enriching IOCs from a campaign event

DO NOT USE when:
- Batch-enriching IOCs from external sources (use cf_batch_intelligence_enrichment)

TRIGGER PATTERNS: "threat campaign", "Cloudforce One", "campaign IOC", "campaign event", "threat intel"`,

  cf_client_side_threat_analysis: `Analyzes a suspicious client-side script detected by PageShield: script details, connections, and cookies.

USE this tool when:
- PageShield flagged a suspicious third-party script
- Investigating Magecart-style client-side attacks
- Reviewing script behavior on sensitive pages

DO NOT USE when:
- Investigating server-side WAF events (use cf_waf_incident_triage)

TRIGGER PATTERNS: "PageShield", "client-side script", "Magecart", "suspicious script", "third-party script"`,

  cf_cloud_onramp_discovery: `Discovers Magic Cloud Networking resources: cloud providers, VPCs, and setup requirements for onramp planning.

USE this tool when:
- Planning cloud interconnection with AWS/GCP/Azure
- Discovering VPC resources for Magic Cloud onramp
- Reviewing cloud provider setup requirements

DO NOT USE when:
- Investigating existing tunnel failures (use cf_emergency_network_triage)

TRIGGER PATTERNS: "Magic Cloud", "cloud onramp", "VPC discovery", "cloud interconnect", "cloud networking"`,

  cf_connectivity_investigation: `Investigates WARP connectivity issues: latency degradation analysis or mass disconnection event diagnosis.

USE this tool when:
- WARP clients report latency spikes in a region
- Mass WARP disconnection event detected
- Correlating DEX test results with tunnel health

DO NOT USE when:
- Investigating device enrollment issues (use cf_enrollment_investigation)

TRIGGER PATTERNS: "WARP connectivity", "latency degradation", "mass disconnect", "DEX test", "tunnel health"`,

  cf_crawl_failure_diagnosis: `Diagnoses web crawl failures by comparing failed vs successful job configurations and error patterns.

USE this tool when:
- A Browser Rendering crawl job started failing
- Comparing failed and successful crawl configs
- Investigating crawl error rate spikes

DO NOT USE when:
- Evaluating extraction methods for a new URL (use cf_extraction_method_evaluation)

TRIGGER PATTERNS: "crawl failure", "crawl job", "Browser Rendering error", "crawl diagnosis"`,

  cf_credential_leak_assessment: `Assesses leaked credential exposure for a zone: detections, token validation rules, and rate limiting coverage.

USE this tool when:
- Checking if a zone has leaked credential detections
- Reviewing credential stuffing protections
- Auditing auth endpoint rate limiting coverage

DO NOT USE when:
- Investigating API token compromise (use cf_account_security_investigation)

TRIGGER PATTERNS: "credential leak", "leaked credentials", "credential stuffing", "auth endpoint", "leaked password"`,

  cf_credential_rotation_audit: `Audits credential/deploy-token usage across build configs, secret stores, and Pages projects for rotation planning.

USE this tool when:
- Planning credential or deploy token rotation
- Finding all dependencies on a specific credential
- Auditing secret store usage across projects

DO NOT USE when:
- Investigating leaked credentials in traffic (use cf_credential_leak_assessment)

TRIGGER PATTERNS: "credential rotation", "deploy token", "secret store", "rotation audit", "token dependency"`,

  cf_deployment_readiness_check: `Validates Worker/Pages deployment readiness: KV/D1/R2/Secrets bindings, Durable Objects, or CI/CD config.

USE this tool when:
- Pre-flight checking a Worker deployment for binding correctness
- Verifying Durable Objects namespace setup
- Validating Pages CI/CD trigger configuration

DO NOT USE when:
- Investigating Pages build failures (use cf_build_pipeline_investigation)

TRIGGER PATTERNS: "deployment readiness", "binding check", "Durable Objects", "KV binding", "D1 binding"`,

  cf_device_posture_triage: `Triages a device posture rule failure: fetches rule config, identifies affected devices, and checks posture status.

USE this tool when:
- A posture rule alert fired and needs investigation
- Identifying devices failing a specific posture check
- Reviewing posture rule configuration and affected scope

DO NOT USE when:
- Investigating WARP connectivity issues (use cf_connectivity_investigation)

TRIGGER PATTERNS: "device posture", "posture rule", "posture failure", "device compliance", "endpoint posture"`,

  cf_dex_baseline_assessment: `Assesses Digital Experience (DEX) test infrastructure readiness: test inventory, fleet coverage, and colos.

USE this tool when:
- Evaluating DEX test coverage and fleet health
- Baselining DEX infrastructure before onboarding
- Reviewing fleet device distribution across colos

DO NOT USE when:
- Investigating WARP connectivity degradation (use cf_connectivity_investigation)

TRIGGER PATTERNS: "DEX baseline", "digital experience", "DEX test", "fleet assessment", "DEX readiness"`,

  cf_dlp_compliance_mapping: `Maps DLP profiles and entries to regulatory compliance requirements and identifies gateway rule coverage gaps.

USE this tool when:
- Mapping DLP profiles to PCI/HIPAA/GDPR requirements
- Assessing DLP coverage for a compliance audit
- Identifying unprotected data categories

DO NOT USE when:
- Investigating a specific DLP violation (use cf_dlp_violation_triage)

TRIGGER PATTERNS: "DLP compliance", "data loss prevention", "PCI DLP", "HIPAA DLP", "GDPR DLP"`,

  cf_dlp_violation_triage: `Triages a DLP violation alert: retrieves profile/entry details, identifies source device, and checks gateway rules.

USE this tool when:
- A DLP violation alert needs source attribution
- Investigating which user/device triggered a DLP match
- Reviewing DLP profile patterns for a violation

DO NOT USE when:
- Auditing overall DLP compliance coverage (use cf_dlp_compliance_mapping)

TRIGGER PATTERNS: "DLP violation", "DLP alert", "data leak", "DLP triage", "sensitive data detection"`,

  cf_dns_incident_triage: `Triages DNS incidents: resolution failures, sync failures, or degradation by checking records, DNSSEC, and firewall clusters.

USE this tool when:
- DNS resolution is failing for a domain
- Investigating DNS sync or propagation issues
- Checking DNSSEC configuration during an outage

DO NOT USE when:
- Validating DNS records during migration (use cf_dns_migration_validation)

TRIGGER PATTERNS: "DNS incident", "DNS failure", "DNSSEC issue", "DNS resolution", "DNS outage"`,

  cf_dns_migration_validation: `Validates DNS migration readiness: record inventory, DNSSEC status, and configuration completeness for multiple domains.

USE this tool when:
- Validating DNS records before cutting over to Cloudflare
- Auditing DNS configuration completeness post-migration
- Checking multiple domains for migration readiness

DO NOT USE when:
- Investigating active DNS resolution failures (use cf_dns_incident_triage)

TRIGGER PATTERNS: "DNS migration", "domain migration", "DNS cutover", "DNS validation", "nameserver migration"`,

  cf_domain_portfolio_audit: `Audits domain portfolio: in-progress transfers with deadline tracking or quarterly renewal audit with expiration risk.

USE this tool when:
- Tracking bulk domain transfer progress
- Auditing domain renewals and expiration risk
- Detecting orphaned domains without active zones

DO NOT USE when:
- Checking DNS records for a single domain (use cf_dns_incident_triage)

TRIGGER PATTERNS: "domain portfolio", "domain transfer", "domain renewal", "domain expiry", "registrar audit"`,

  cf_email_auth_remediation: `Diagnoses email authentication failures by analyzing SPF, DKIM, and DMARC DNS records for a domain.

USE this tool when:
- Emails failing SPF/DKIM/DMARC validation
- Troubleshooting email deliverability issues
- Auditing email authentication DNS records

DO NOT USE when:
- Verifying email forwarding rules (use cf_email_forwarding_verification)

TRIGGER PATTERNS: "SPF failure", "DKIM failure", "DMARC", "email auth", "email deliverability"`,

  cf_email_forwarding_verification: `Verifies email routing rules against expected forwarding mappings and checks catch-all and DNS configuration.

USE this tool when:
- Validating email forwarding rules are correctly configured
- Checking catch-all routing behavior
- Auditing email routing DNS records

DO NOT USE when:
- Fixing SPF/DKIM/DMARC issues (use cf_email_auth_remediation)

TRIGGER PATTERNS: "email forwarding", "email routing", "catch-all", "email verification", "mail routing"`,

  cf_embedding_readiness_check: `Validates Vectorize index readiness: compatible AI models, index stats, and optional similarity query test.

USE this tool when:
- Pre-flight checking a Vectorize index before RAG deployment
- Verifying embedding model compatibility with an index
- Running a test similarity query for retrieval validation

DO NOT USE when:
- Auditing multiple vector indexes (use cf_vector_index_audit)

TRIGGER PATTERNS: "Vectorize", "embedding readiness", "vector index", "similarity query", "RAG readiness"`,

  cf_emergency_network_triage: `Emergency triage for Magic Transit/WAN: tunnel failures, DDoS false positives, or BGP abuse investigations.

USE this tool when:
- IPsec/GRE tunnel down alert fires
- DDoS mitigation is causing false positive blocks
- BGP abuse detected on Magic Transit prefixes

DO NOT USE when:
- Investigating WARP client connectivity (use cf_connectivity_investigation)

TRIGGER PATTERNS: "tunnel failure", "Magic Transit", "DDoS false positive", "GRE tunnel", "IPsec tunnel"`,

  cf_enrollment_investigation: `Investigates WARP device enrollments: registration details, enrollment window analysis, and audit log correlation.

USE this tool when:
- Suspicious device enrollment detected
- Auditing enrollments within a time window
- Tracing enrollment source by IP address

DO NOT USE when:
- Investigating device posture failures (use cf_device_posture_triage)

TRIGGER PATTERNS: "WARP enrollment", "device registration", "enrollment audit", "suspicious enrollment"`,

  cf_extraction_method_evaluation: `Evaluates Browser Rendering extraction methods (markdown, text, screenshot, JSON) against a sample URL with capacity check.

USE this tool when:
- Choosing the best extraction method for a content source
- Comparing extraction quality across methods
- Verifying Browser Rendering capacity for new workload

DO NOT USE when:
- Diagnosing failing crawl jobs (use cf_crawl_failure_diagnosis)

TRIGGER PATTERNS: "Browser Rendering", "content extraction", "extraction method", "web scraping", "page extraction"`,

  cf_firewall_effectiveness_audit: `Audits a DNS Firewall cluster: configuration, cache settings, upstream health, and query analytics.

USE this tool when:
- Auditing DNS Firewall cluster effectiveness
- Reviewing cache hit ratios and upstream configurations
- Investigating DNS Firewall query patterns

DO NOT USE when:
- Investigating DNS record resolution issues (use cf_dns_incident_triage)

TRIGGER PATTERNS: "DNS Firewall", "firewall effectiveness", "DNS cache", "upstream DNS", "firewall audit"`,

  cf_fleet_version_compliance: `Checks WARP fleet version compliance against a minimum version and generates an enforcement plan.

USE this tool when:
- Enforcing minimum WARP client version across fleet
- Assessing compliance rate by OS or version
- Planning WARP client upgrade rollout

DO NOT USE when:
- Investigating device posture rule failures (use cf_device_posture_triage)

TRIGGER PATTERNS: "WARP version", "fleet compliance", "client version", "version enforcement", "WARP upgrade"`,

  cf_gateway_operations_audit: `Audits AI Gateway operations: cost spike analysis with log inspection or evaluation quality review.

USE this tool when:
- AI Gateway costs spiked unexpectedly
- Reviewing AI Gateway evaluation quality scores
- Auditing gateway log patterns for anomalies

DO NOT USE when:
- Investigating AI model availability (use cf_model_catalog_explorer)
- Diagnosing AI provider outages (use cf_provider_outage_diagnosis)

TRIGGER PATTERNS: "AI Gateway", "gateway cost", "gateway audit", "AI cost spike", "gateway evaluation"`,

  cf_gateway_rule_audit: `Audits Zero Trust Gateway DNS/HTTP/network rules and associated lists for policy compliance review.

USE this tool when:
- Auditing Gateway firewall rules against security policy
- Reviewing DNS/HTTP/network rule configurations
- Checking Gateway list contents and rule coverage

DO NOT USE when:
- Investigating Access application configs (use cf_access_architecture_landscape)

TRIGGER PATTERNS: "Gateway rules", "Zero Trust Gateway", "DNS policy", "HTTP policy", "gateway audit"`,

  cf_hyperdrive_performance_audit: `Audits Hyperdrive connection pool configuration and compares latency against D1 baseline.

USE this tool when:
- Hyperdrive database queries are slow
- Comparing Hyperdrive vs D1 query performance
- Reviewing Hyperdrive connection pool settings

DO NOT USE when:
- Investigating D1 database incidents (use cf_platform_incident_triage)

TRIGGER PATTERNS: "Hyperdrive", "connection pool", "database latency", "Hyperdrive performance"`,

  cf_identity_incident_triage: `Triages identity infrastructure incidents: SSO outages, token expirations, and SCIM sync failures.

USE this tool when:
- SSO login failures reported by users
- Service tokens expiring or expired
- SCIM user/group sync failures detected

DO NOT USE when:
- Auditing Access application architecture (use cf_access_architecture_landscape)

TRIGGER PATTERNS: "SSO outage", "token expiration", "SCIM sync", "identity incident", "login failure"`,

  cf_image_variant_audit: `Audits Cloudflare Images variant inventory, detects naming conflicts, and validates proposed dimensions.

USE this tool when:
- Planning new image variant additions
- Checking for variant naming conflicts
- Auditing existing variant dimension coverage

DO NOT USE when:
- Analyzing video storage usage (use cf_storage_usage_analysis)

TRIGGER PATTERNS: "image variant", "Images audit", "variant conflict", "image dimensions", "variant naming"`,

  cf_incident_triage: `Triages load balancer incidents: pool failovers with health check analysis or traffic surge with queue diagnostics.

USE this tool when:
- Load balancer pool failover alert fired
- Traffic surge overwhelming origin pools
- Investigating origin health check failures

DO NOT USE when:
- Auditing pool topology pre-deployment (use cf_pool_topology_audit)

TRIGGER PATTERNS: "load balancer", "pool failover", "origin health", "traffic surge", "LB incident"`,

  cf_interconnect_capacity_review: `Reviews CNI interconnect capacity: slot availability, utilization, and expansion options at a facility.

USE this tool when:
- Interconnect utilization approaching capacity
- Planning capacity expansion at a facility
- Reviewing available interconnect slots

DO NOT USE when:
- Onboarding a new Magic Transit site (use cf_site_onboarding_assessment)

TRIGGER PATTERNS: "interconnect capacity", "CNI review", "facility capacity", "interconnect slots", "CNI expansion"`,

  cf_livestream_readiness: `Assesses RealtimeKit livestream readiness: app config, presets, webhooks, and coordination checklist.

USE this tool when:
- Planning a livestream event on RealtimeKit
- Validating preset and webhook configurations
- Generating AV team coordination checklist

DO NOT USE when:
- Diagnosing live broadcast failures (use cf_broadcast_diagnosis)

TRIGGER PATTERNS: "livestream", "RealtimeKit", "livestream readiness", "event streaming", "RTMP"`,

  cf_log_destination_readiness: `Validates Logpush destination readiness: dataset support, existing job conflicts, and field availability.

USE this tool when:
- Setting up a new Logpush destination
- Checking for existing job conflicts on a dataset
- Verifying available log fields for a dataset

DO NOT USE when:
- Investigating alert delivery issues (use cf_sre_alert_investigation)

TRIGGER PATTERNS: "Logpush", "log destination", "log pipeline", "Logpush setup", "log delivery"`,

  cf_meeting_compliance_package: `Assembles a compliance package for a RealtimeKit meeting session: participants, duration, and session metadata.

USE this tool when:
- Generating compliance records for a completed meeting
- Auditing meeting participation for regulatory needs

DO NOT USE when:
- Triaging an active meeting with disconnections (use cf_meeting_incident_triage)

TRIGGER PATTERNS: "meeting compliance", "session audit", "meeting record", "compliance package"`,

  cf_meeting_incident_triage: `Triages active meeting disconnections: participant status, session diagnostics, and reconnection analysis.

USE this tool when:
- Participants disconnecting from an active meeting
- Investigating meeting quality degradation
- Analyzing participant connection failures

DO NOT USE when:
- Generating post-meeting compliance records (use cf_meeting_compliance_package)

TRIGGER PATTERNS: "meeting disconnect", "meeting incident", "participant drop", "meeting triage"`,

  cf_model_catalog_explorer: `Searches and lists Workers AI models with filtering by task type, author, and keyword. Includes fine-tune job info.

USE this tool when:
- Finding available AI models for a specific task
- Comparing Workers AI model options
- Checking fine-tune job status for models

DO NOT USE when:
- Running inference on a model (this only lists models)
- Checking AI Gateway logs (use cf_gateway_operations_audit)

TRIGGER PATTERNS: "AI models", "Workers AI", "model catalog", "fine-tune", "text generation models"`,

  cf_monetization_health_check: `Checks account monetization health: billing standing, zone eligibility, and pay-per-crawl configuration.

USE this tool when:
- Verifying account billing standing for monetization
- Checking zone pay-per-crawl eligibility
- Auditing monetization configuration status

DO NOT USE when:
- Analyzing overall billing costs (use cf_billing_cost_analysis)

TRIGGER PATTERNS: "monetization", "pay-per-crawl", "billing health", "zone eligibility"`,

  cf_network_infrastructure_assessment: `Assesses network infrastructure: branch onboarding readiness or tunnel failover redundancy analysis.

USE this tool when:
- Evaluating infrastructure for new branch office
- Assessing tunnel redundancy and failover gaps
- Planning network expansion with WARP and tunnels

DO NOT USE when:
- Investigating active tunnel failures (use cf_emergency_network_triage)

TRIGGER PATTERNS: "branch onboarding", "tunnel failover", "network assessment", "infrastructure readiness"`,

  cf_onboarding_readiness_check: `Assesses IAM configuration readiness: roles, permission groups, resource groups, and member inventory.

USE this tool when:
- Preparing account for new team member onboarding
- Auditing IAM roles and permission structure
- Reviewing resource group configurations

DO NOT USE when:
- Migrating accounts between orgs (use cf_org_migration_assessment)

TRIGGER PATTERNS: "IAM audit", "onboarding readiness", "permission groups", "role inventory", "member access"`,

  cf_org_migration_assessment: `Assesses organization migration readiness: entitlements, members, zone inventory, and post-migration verification.

USE this tool when:
- Planning account migration between organizations
- Verifying entitlement capacity in target org
- Running post-migration verification checks

DO NOT USE when:
- Auditing IAM within a single account (use cf_onboarding_readiness_check)

TRIGGER PATTERNS: "org migration", "account migration", "organization move", "tenant migration"`,

  cf_page_speed_baseline: `Establishes page speed baselines: Observatory test availability, RUM config, and URL filter rule coverage.

USE this tool when:
- Setting up speed monitoring for a page
- Checking existing Observatory test results
- Reviewing RUM URL filter coverage

DO NOT USE when:
- Investigating performance regression (use cf_performance_regression_analysis)

TRIGGER PATTERNS: "page speed", "Observatory", "RUM baseline", "speed test", "Core Web Vitals"`,

  cf_pcap_traffic_investigation: `Investigates Magic Transit traffic using GRE tunnel inventory, site connector mapping, and PCAP capture details.

USE this tool when:
- Analyzing Magic Transit traffic patterns
- Reviewing PCAP captures for traffic investigation
- Correlating tunnel data with site connectors

DO NOT USE when:
- Investigating tunnel failures (use cf_emergency_network_triage)

TRIGGER PATTERNS: "PCAP", "traffic investigation", "Magic Transit traffic", "packet capture", "GRE traffic"`,

  cf_performance_regression_analysis: `Analyzes performance regressions: Observatory speed tests, cache analytics, and metric segmentation around a change point.

USE this tool when:
- Page performance degraded after a deployment
- Investigating cache hit ratio drops
- Analyzing before/after performance metrics

DO NOT USE when:
- Setting up initial speed baselines (use cf_page_speed_baseline)

TRIGGER PATTERNS: "performance regression", "speed regression", "cache miss", "TTFB increase", "performance drop"`,

  cf_phishing_takedown: `Investigates a brand protection alert for phishing takedown: domain intel, URL scan, and evidence assembly.

USE this tool when:
- Brand protection flagged a typosquatting domain
- Assembling evidence for a phishing takedown request
- Investigating suspicious domains impersonating your brand

DO NOT USE when:
- Batch-enriching IOCs (use cf_batch_intelligence_enrichment)

TRIGGER PATTERNS: "phishing takedown", "brand protection", "typosquatting", "phishing domain"`,

  cf_pipeline_infrastructure_survey: `Surveys pipeline infrastructure primitives: Queues, Pipelines, R2 buckets, Hyperdrive, and Workers inventory.

USE this tool when:
- Auditing data pipeline resource inventory
- Reviewing Queues/Pipelines/R2 configuration
- Planning pipeline infrastructure changes

DO NOT USE when:
- Investigating specific platform incidents (use cf_platform_incident_triage)

TRIGGER PATTERNS: "pipeline survey", "Queues inventory", "R2 buckets", "pipeline infrastructure"`,

  cf_platform_incident_triage: `Triages platform primitive incidents: Queue DLQ overflow, D1 latency spikes, or Workflow failure rate.

USE this tool when:
- Queue dead-letter queue overflowing
- D1 database experiencing latency spikes
- Workflow failure rate increasing

DO NOT USE when:
- Surveying infrastructure inventory (use cf_pipeline_infrastructure_survey)

TRIGGER PATTERNS: "Queue DLQ", "D1 incident", "Workflow failure", "platform incident", "queue overflow"`,

  cf_pool_topology_audit: `Audits load balancer pool topology: origin health, pool configuration, health check settings, and naming conflicts.

USE this tool when:
- Pre-deployment verification of LB pool changes
- Auditing origin pool health and configuration
- Checking for pool naming conflicts

DO NOT USE when:
- Investigating active LB failover (use cf_incident_triage)

TRIGGER PATTERNS: "pool topology", "load balancer audit", "origin pool", "health check audit", "LB pool"`,

  cf_prefix_onboarding_readiness: `Validates BYOIP prefix onboarding: CIDR conflict detection, available services, and delegation status.

USE this tool when:
- Onboarding a new IP prefix to Cloudflare
- Checking for CIDR conflicts with existing prefixes
- Verifying prefix delegation and service binding

DO NOT USE when:
- Auditing existing address map assignments (use cf_address_map_audit)

TRIGGER PATTERNS: "BYOIP onboarding", "prefix onboarding", "CIDR conflict", "IP prefix", "bring your own IP"`,

  cf_provider_outage_diagnosis: `Diagnoses AI provider outages via AI Gateway: error rate analysis, log sampling, and failover verification.

USE this tool when:
- AI provider (OpenAI, Anthropic, etc.) appears down
- AI Gateway showing elevated error rates
- Verifying AI Gateway failover behavior

DO NOT USE when:
- Analyzing AI Gateway costs (use cf_gateway_operations_audit)

TRIGGER PATTERNS: "AI outage", "provider outage", "AI Gateway errors", "model failover", "AI provider down"`,

  cf_rag_deployment_monitor: `Monitors an AiSearch RAG deployment: instance config, indexing jobs, source status, and test query validation.

USE this tool when:
- Verifying AiSearch RAG deployment health
- Checking indexing job completion status
- Running test queries against a RAG instance

DO NOT USE when:
- Diagnosing search relevance issues (use cf_search_relevance_diagnosis)

TRIGGER PATTERNS: "AiSearch", "RAG deployment", "indexing jobs", "RAG monitor", "AiSearch health"`,

  cf_resource_catalog_review: `Reviews resource library catalog: application inventory with staleness classification and usage assessment.

USE this tool when:
- Auditing resource catalog for stale applications
- Identifying deprecated or unused resources
- Reviewing application lifecycle status

DO NOT USE when:
- Auditing resource sharing between accounts (use cf_resource_sharing_audit)

TRIGGER PATTERNS: "resource catalog", "stale applications", "resource review", "application inventory"`,

  cf_resource_sharing_audit: `Audits cross-account resource shares: inventory, recipient access, and organizational boundary verification.

USE this tool when:
- Auditing resource sharing between accounts
- Verifying recipients are within org boundaries
- Reviewing share access permissions

DO NOT USE when:
- Reviewing resource catalog for staleness (use cf_resource_catalog_review)

TRIGGER PATTERNS: "resource sharing", "cross-account", "share audit", "resource access", "org boundary"`,

  cf_rfi_scoping: `Scopes a Cloudforce One Request for Information (RFI) by checking existing intel events and open requests.

USE this tool when:
- Preparing an intelligence request for a threat actor
- Checking if similar RFIs already exist
- Scoping a new RFI with industry context

DO NOT USE when:
- Investigating specific campaign IOCs (use cf_campaign_ioc_investigation)

TRIGGER PATTERNS: "RFI", "intelligence request", "Cloudforce One RFI", "threat actor", "PIR"`,

  cf_search_relevance_diagnosis: `Diagnoses search relevance issues: AiSearch vs Vectorize result comparison with similarity score analysis.

USE this tool when:
- AiSearch returning irrelevant results for specific queries
- Comparing AiSearch and Vectorize retrieval quality
- Diagnosing embedding similarity score gaps

DO NOT USE when:
- Monitoring RAG deployment health (use cf_rag_deployment_monitor)

TRIGGER PATTERNS: "search relevance", "poor search results", "relevance diagnosis", "similarity scores"`,

  cf_security_posture_audit: `Audits security posture across zones: TLS certificate expiration tracking or WAF policy coverage assessment.

USE this tool when:
- Auditing TLS certificates for expiration risk
- Assessing WAF coverage across zones
- Running PCI-DSS scoped security review

DO NOT USE when:
- Investigating active WAF incidents (use cf_waf_incident_triage)

TRIGGER PATTERNS: "security posture", "TLS audit", "certificate expiry", "WAF coverage", "security audit"`,

  cf_site_onboarding_assessment: `Assesses Magic WAN site onboarding readiness: existing site inventory, interconnects, and template selection.

USE this tool when:
- Planning a new Magic WAN site deployment
- Reviewing existing sites as configuration templates
- Checking interconnect availability at target facility

DO NOT USE when:
- Investigating existing tunnel issues (use cf_emergency_network_triage)

TRIGGER PATTERNS: "site onboarding", "Magic WAN site", "new site", "site assessment", "WAN onboarding"`,

  cf_spectrum_proxy_audit: `Audits Spectrum proxy readiness: port conflict detection, protocol validation, and reference app comparison.

USE this tool when:
- Planning a new Spectrum application deployment
- Checking for TCP/UDP port conflicts
- Reviewing existing Spectrum app configurations

DO NOT USE when:
- Investigating load balancer pool issues (use cf_pool_topology_audit)

TRIGGER PATTERNS: "Spectrum", "TCP proxy", "UDP proxy", "port conflict", "Spectrum audit"`,

  cf_sre_alert_investigation: `Investigates a firing SRE alert: policy config, delivery history, zone health, and logpush pipeline status.

USE this tool when:
- An alert fired and needs root cause analysis
- Checking alert delivery history for gaps
- Correlating alerts with zone health and log delivery

DO NOT USE when:
- Auditing alert policies across accounts (use cf_alert_policy_audit)

TRIGGER PATTERNS: "SRE alert", "alert investigation", "notification policy", "alert firing", "log pipeline"`,

  cf_ssl_validation_diagnosis: `Diagnoses SSL certificate validation failures for custom hostnames: DCV status, settings, and blockers.

USE this tool when:
- Custom hostname SSL stuck in pending validation
- Diagnosing DCV (Domain Control Validation) failures
- Investigating systematic SSL provisioning issues

DO NOT USE when:
- Auditing TLS certificates at account level (use cf_security_posture_audit)

TRIGGER PATTERNS: "SSL validation", "custom hostname SSL", "DCV failure", "certificate pending", "SSL diagnosis"`,

  cf_storage_usage_analysis: `Analyzes Cloudflare Stream video storage usage: inventory, storage breakdown by creator, and date filtering.

USE this tool when:
- Auditing video storage usage and costs
- Identifying high-storage creators
- Reviewing video inventory by date range

DO NOT USE when:
- Auditing image variants (use cf_image_variant_audit)

TRIGGER PATTERNS: "video storage", "Stream usage", "storage analysis", "video inventory", "creator storage"`,

  cf_strategic_security_report: `Generates strategic security reports: CISO attack surface briefing or quarterly PIR alignment review.

USE this tool when:
- Preparing CISO-level attack surface briefing
- Quarterly PIR/RFI portfolio alignment review
- Correlating attack surface issues with threat campaigns

DO NOT USE when:
- Investigating a specific security incident (use cf_account_security_investigation)

TRIGGER PATTERNS: "CISO briefing", "attack surface", "strategic security", "PIR alignment", "security report"`,

  cf_tenant_hostname_readiness: `Checks SaaS tenant custom hostname readiness: conflict detection, SSL provisioning, and fallback origin status.

USE this tool when:
- Onboarding a new tenant custom hostname
- Checking for hostname conflicts before provisioning
- Verifying SSL readiness for a tenant domain

DO NOT USE when:
- Diagnosing SSL validation failures (use cf_ssl_validation_diagnosis)

TRIGGER PATTERNS: "tenant hostname", "custom hostname", "SaaS hostname", "hostname readiness", "tenant onboarding"`,

  cf_threat_triage: `Triages a suspicious email: message analysis, URL scanning, and sender domain WHOIS enrichment.

USE this tool when:
- Email security flagged a suspicious message
- Investigating phishing email with suspicious URLs
- Enriching sender domain with WHOIS intelligence

DO NOT USE when:
- Investigating brand impersonation domains (use cf_phishing_takedown)

TRIGGER PATTERNS: "email threat", "suspicious email", "email triage", "phishing email", "email security"`,

  cf_vector_index_audit: `Audits all Vectorize indexes in an account: configuration, dimension analysis, and AiSearch binding coverage.

USE this tool when:
- Auditing all vector indexes for deprecated configurations
- Reviewing Vectorize-to-AiSearch binding coverage
- Identifying indexes with deprecated embedding dimensions

DO NOT USE when:
- Checking a single index readiness (use cf_embedding_readiness_check)

TRIGGER PATTERNS: "vector index audit", "Vectorize audit", "index inventory", "embedding dimensions"`,

  cf_waf_incident_triage: `Emergency WAF triage: collects all rulesets, custom rules, managed rules, and rate limits for rapid response.

USE this tool when:
- Active attack requiring immediate WAF assessment
- Emergency lockdown needing full rule inventory
- Rapid WAF configuration snapshot during incident

DO NOT USE when:
- Investigating specific managed WAF rules (use cf_waf_rule_investigation)

TRIGGER PATTERNS: "WAF incident", "active attack", "emergency lockdown", "WAF triage", "WAF rules"`,

  cf_waf_rule_investigation: `Investigates managed WAF rule groups and individual rule configurations for a zone's WAF packages.

USE this tool when:
- Investigating false positives from managed WAF rules
- Reviewing WAF rule group configurations
- Checking managed rule sensitivity levels

DO NOT USE when:
- Responding to an active attack (use cf_waf_incident_triage)

TRIGGER PATTERNS: "WAF rules", "managed rules", "WAF false positive", "rule investigation", "WAF package"`,

  cf_waiting_room_readiness: `Validates Waiting Room readiness: configuration audit, scheduling conflict detection, and event overlap check.

USE this tool when:
- Planning a flash sale or high-traffic event
- Checking Waiting Room configuration before release
- Detecting scheduling conflicts with existing events

DO NOT USE when:
- Investigating load balancer pool issues (use cf_incident_triage)

TRIGGER PATTERNS: "Waiting Room", "flash sale", "queue readiness", "event scheduling", "traffic queue"`,

  cf_web3_gateway_readiness: `Assesses Web3 IPFS gateway hostname readiness: DNS conflicts, existing gateway config, and zone compatibility.

USE this tool when:
- Setting up a new Web3 IPFS gateway hostname
- Checking DNS conflicts for a gateway subdomain
- Reviewing existing Web3 gateway configurations

DO NOT USE when:
- Managing general DNS records (use cf_dns_incident_triage)

TRIGGER PATTERNS: "Web3 gateway", "IPFS gateway", "Web3 readiness", "IPFS hostname"`,

  cf_weekly_threat_landscape: `Generates a weekly threat landscape report: DDoS trends, top attacked targets, BGP anomalies, and geographic/industry breakdown.

USE this tool when:
- Preparing weekly security briefing
- Reviewing DDoS attack trends and patterns
- Analyzing threat landscape by region or industry

DO NOT USE when:
- Investigating a specific threat campaign (use cf_campaign_ioc_investigation)

TRIGGER PATTERNS: "threat landscape", "weekly report", "DDoS trends", "attack trends", "threat briefing"`,

  cf_worker_dependency_diagnosis: `Diagnoses a failing Worker script: error analytics, binding dependencies, deployment correlation, and tail log analysis.

USE this tool when:
- Worker script started throwing errors
- Correlating Worker errors with recent deployments
- Diagnosing binding dependency failures

DO NOT USE when:
- Checking deployment readiness (use cf_deployment_readiness_check)

TRIGGER PATTERNS: "Worker error", "Worker diagnosis", "script failure", "Worker binding", "deployment correlation"`,

  cf_zaraz_migration_readiness: `Assesses Zaraz tag migration readiness: current config, history, consent status, and cross-zone comparison.

USE this tool when:
- Planning Zaraz tag changes (e.g., UA to GA4 migration)
- Auditing Zaraz configuration across zones
- Reviewing Zaraz consent and history settings

DO NOT USE when:
- Investigating client-side scripts (use cf_client_side_threat_analysis)

TRIGGER PATTERNS: "Zaraz migration", "Zaraz tags", "tag management", "GA4 migration", "Zaraz config"`,

  cf_zone_readiness_check: `Validates zone onboarding readiness: activation status, SSL mode, required DNS records, and security settings.

USE this tool when:
- Verifying a newly added zone is correctly configured
- Checking required DNS records exist after onboarding
- Validating zone SSL and security baseline

DO NOT USE when:
- Migrating DNS records between providers (use cf_dns_migration_validation)

TRIGGER PATTERNS: "zone readiness", "zone onboarding", "zone check", "new zone", "zone activation"`,
};
