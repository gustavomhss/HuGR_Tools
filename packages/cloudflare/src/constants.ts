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
