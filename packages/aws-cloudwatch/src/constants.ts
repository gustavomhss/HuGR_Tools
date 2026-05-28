// AWS CloudWatch MCP server constants

export const MCP_SERVER_NAME = "hugr-aws-cloudwatch";
export const MCP_SERVER_VERSION = "1.0.0";

// === TOKEN BUDGETS ===
export const TOKEN_BUDGET_CONCISE = 2_000;
export const TOKEN_BUDGET_DETAILED = 5_000;
export const TOKEN_BUDGET_HARD_LIMIT = 5_000;

// === TIMEOUTS ===
export const API_CALL_TIMEOUT_MS = 15_000;

// === PAGINATION ===
export const MAX_RESULTS_DEFAULT = 10;
export const MAX_RESULTS_DETAILED = 50;

// === CSV (RFC 4180) ===
export const CSV_DELIMITER = ",";

// === TOKEN ESTIMATION ===
export const CHARS_PER_TOKEN = 4;

// === AWS CONFIG ===
export const AWS_DEFAULT_REGION = "us-east-1";

// === TIER SYSTEM ===
export type Tier = "free" | "pro" | "team" | "enterprise";

export const TIER_QUOTAS: Record<Tier, number> = {
  free: 50,
  pro: 1_000,
  team: 5_000,
  enterprise: Infinity,
};

export const FREE_TRIAL_DAYS = 14;

// === CLOUDWATCH DEFAULTS ===
export const DEFAULT_LOG_LIMIT = 100;
export const DEFAULT_METRIC_PERIOD = 300; // 5 minutes
export const DEFAULT_METRIC_LOOKBACK_HOURS = 3;
export const MAX_LOG_EVENTS = 10_000;
