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
} from "./adapter/client.js";
export type { PagerDutyClientConfig } from "./adapter/client.js";

// PagerDuty resilience (re-exported from kernel http layer)
export { withRetry } from "@hugr/kernel/http";
export type { RetryPolicy as RetryOptions } from "@hugr/kernel/http";
export { CircuitBreaker } from "@hugr/kernel/http";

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
  handleRequest,
} from "./server.js";

// Re-export kernel tool types for consumers
export type { ToolContext, ToolModule as ToolHandler } from "@hugr/kernel/tool";
export type { User as HugrUser } from "@hugr/kernel/ports";
