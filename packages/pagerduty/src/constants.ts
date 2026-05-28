// PagerDuty MCP server constants

export const MCP_SERVER_NAME = "hugr-pagerduty";
export const MCP_SERVER_VERSION = "1.0.0";

// === TOKEN BUDGETS ===
export const TOKEN_BUDGET_CONCISE = 2_000;
export const TOKEN_BUDGET_DETAILED = 5_000;
export const TOKEN_BUDGET_HARD_LIMIT = 5_000;

// === TIMEOUTS ===
export const API_CALL_TIMEOUT_MS = 15_000;
export const CIRCUIT_BREAKER_THRESHOLD = 5;
export const CIRCUIT_BREAKER_RESET_MS = 60_000;

// === PAGINATION ===
export const MAX_RESULTS_DEFAULT = 10;
export const MAX_RESULTS_DETAILED = 50;

// === CSV (RFC 4180) ===
export const CSV_DELIMITER = ",";

// === TOKEN ESTIMATION ===
export const CHARS_PER_TOKEN = 4;

// === PAGERDUTY API ===
export const PAGERDUTY_API_BASE = "https://api.pagerduty.com";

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
