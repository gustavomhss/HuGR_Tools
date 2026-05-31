// Cloudflare MCP server constants

export const MCP_SERVER_NAME = "hugr-cloudflare";
export const MCP_SERVER_VERSION = "1.0.0";

// === TOKEN BUDGETS ===
export const TOKEN_BUDGET_CONCISE = 2_000;
export const TOKEN_BUDGET_DETAILED = 5_000;
export const TOKEN_BUDGET_HARD_LIMIT = 5_000;

// === TIMEOUTS ===
export const API_CALL_TIMEOUT_MS = 15_000; // Cloudflare can be slower than Datadog
export const CIRCUIT_BREAKER_THRESHOLD = 5;
export const CIRCUIT_BREAKER_RESET_MS = 60_000;

// === PAGINATION ===
export const MAX_RESULTS_DEFAULT = 10;
export const MAX_RESULTS_DETAILED = 50;

// === CSV (RFC 4180) ===
export const CSV_DELIMITER = ",";

// === TOKEN ESTIMATION ===
export const CHARS_PER_TOKEN = 4;

// === CLOUDFLARE API ===
export const CF_API_BASE = "https://api.cloudflare.com/client/v4";

// === TIER SYSTEM ===
export type Tier = "free" | "pro" | "team" | "enterprise";

export const TIER_QUOTAS: Record<Tier, number> = {
  free: 50,       // 50 calls/day — generous for evaluation
  pro: 1_000,
  team: 5_000,
  enterprise: Infinity,
};

// Free trial: 14 days of pro access, then drops to free tier
export const FREE_TRIAL_DAYS = 14;

// === FREE TOOLS (25) ===
// Generous free tier: basic inventory, readiness checks, and popular tools.
// Premium: incident triage, deep security audits, compliance, strategic reports.
//
// Typed as `readonly string[]` so consumers can compare against arbitrary tool
// names (e.g. `FREE_TOOLS.includes(meta.name)`) without TS2367 narrowing the
// member type to the literal union.
export const FREE_TOOLS: readonly string[] = [
  // Zone & DNS basics (5)
  "cf_zone_readiness_check",
  "cf_dns_migration_validation",
  "cf_dns_incident_triage",
  "cf_email_auth_remediation",
  "cf_email_forwarding_verification",
  // Security basics (4)
  "cf_ssl_validation_diagnosis",
  "cf_bot_defense_tuning",
  "cf_credential_leak_assessment",
  "cf_waf_rule_investigation",
  // Operational basics (5)
  "cf_alert_policy_audit",
  "cf_onboarding_readiness_check",
  "cf_page_speed_baseline",
  "cf_waiting_room_readiness",
  "cf_billing_cost_analysis",
  // Workers & AI (4)
  "cf_model_catalog_explorer",
  "cf_vector_index_audit",
  "cf_embedding_readiness_check",
  "cf_worker_dependency_diagnosis",
  // Network & connectivity (3)
  "cf_bgp_anomaly_investigation",
  "cf_connectivity_investigation",
  "cf_site_onboarding_assessment",
  // Portfolio & governance (4)
  "cf_domain_portfolio_audit",
  "cf_api_endpoint_governance",
  "cf_resource_catalog_review",
  "cf_image_variant_audit",
];
