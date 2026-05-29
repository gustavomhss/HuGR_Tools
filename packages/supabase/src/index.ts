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

// Adapter — provider clients + SupabaseProvider
export { SupabaseManagementClient, GoTrueAdminClient } from "./adapter/index.js";
export type { SupabaseManagementClientConfig, GoTrueAdminClientConfig, SupabaseProvider } from "./adapter/index.js";

// Formatter (adapter — provider-specific output conventions)
export {
  formatCSV,
  enforceTokenBudget,
  getTokenBudget,
  getMaxResults,
} from "./adapter/supabase-output.js";
export type { EnforceBudgetResult } from "./adapter/supabase-output.js";
export {
  ToolExecutionError,
  handleError,
  noDataError,
  projectNotFoundError,
  organizationNotFoundError,
  validationError,
} from "./adapter/supabase-errors.js";

// Server
export { handleRequest, listTools } from "./server.js";
