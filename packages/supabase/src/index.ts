// @hugr/supabase — MCP server for Supabase Management API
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
  SB_API_BASE,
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

// Supabase client
export {
  SupabaseManagementClient,
} from "./supabase/client.js";
export type { SupabaseClientConfig } from "./supabase/client.js";

// GoTrue Admin client
export {
  GoTrueAdminClient,
} from "./supabase/gotrue-client.js";
export type { GoTrueClientConfig } from "./supabase/gotrue-client.js";

// Supabase resilience
export { withRetry } from "./supabase/retry.js";
export type { RetryOptions } from "./supabase/retry.js";
export { CircuitBreaker } from "./supabase/circuitBreaker.js";

// Formatter
export {
  formatCSV,
  enforceTokenBudget,
  getTokenBudget,
  getMaxResults,
} from "./formatter/output.js";
export type { EnforceBudgetResult } from "./formatter/output.js";
export {
  ToolExecutionError,
  handleError,
  noDataError,
  projectNotFoundError,
  organizationNotFoundError,
  validationError,
} from "./formatter/errors.js";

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
