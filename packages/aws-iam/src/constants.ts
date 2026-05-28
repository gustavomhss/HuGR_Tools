// AWS IAM MCP server constants

export const MCP_SERVER_NAME = "hugr-aws-iam";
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

// === IAM-SPECIFIC CONSTANTS ===
export const ACCESS_KEY_MAX_AGE_DAYS = 90;
export const ACCESS_KEY_WARN_AGE_DAYS = 60;
export const CREDENTIAL_REPORT_MAX_WAIT_MS = 30_000;
export const CREDENTIAL_REPORT_POLL_INTERVAL_MS = 2_000;
