// @hugr/pagerduty — MCP server for PagerDuty API
// Entry point

// Constants
export {
  MCP_SERVER_NAME,
  MCP_SERVER_VERSION,
  TOKEN_BUDGET_CONCISE,
  TOKEN_BUDGET_DETAILED,
  TOKEN_BUDGET_HARD_LIMIT,
  API_CALL_TIMEOUT_MS,
  CIRCUIT_BREAKER_THRESHOLD,
  CIRCUIT_BREAKER_RESET_MS,
  MAX_RESULTS_DEFAULT,
  MAX_RESULTS_DETAILED,
  CSV_DELIMITER,
  CHARS_PER_TOKEN,
  PAGERDUTY_API_BASE,
  TIER_QUOTAS,
  FREE_TRIAL_DAYS,
} from "./constants.js";
export type { Tier } from "./constants.js";

// Types
export type {
  ToolResult,
  PaginationInfo,
  ToolError,
  DetailLevel,
} from "./types/index.js";

// PagerDuty client
export {
  PagerDutyClient,
} from "./pagerduty/client.js";
export type { PagerDutyClientConfig } from "./pagerduty/client.js";

// PagerDuty resilience
export { withRetry } from "./pagerduty/retry.js";
export type { RetryOptions } from "./pagerduty/retry.js";
export { CircuitBreaker } from "./pagerduty/circuitBreaker.js";

// Formatter (adapter — provider-specific output conventions)
export {
  formatCSV,
  enforceTokenBudget,
  getTokenBudget,
  getMaxResults,
} from "./adapter/pagerduty-output.js";
export type { EnforceBudgetResult } from "./adapter/pagerduty-output.js";
export {
  ToolExecutionError,
  handleError,
  noDataError,
  serviceNotFoundError,
  incidentNotFoundError,
  validationError,
  sanitizeForOutput,
  sanitizePathSegments,
} from "./adapter/pagerduty-errors.js";

// Server
export {
  registerTool,
  handleRequest,
} from "./server.js";
export type {
  ToolHandler,
  ToolContext,
  HugrUser,
} from "./server.js";
