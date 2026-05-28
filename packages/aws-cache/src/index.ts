// @hugr/aws-cache — MCP server for AWS ElastiCache + Redshift
// Entry point

export {
  MCP_SERVER_NAME, MCP_SERVER_VERSION,
  TOKEN_BUDGET_CONCISE, TOKEN_BUDGET_DETAILED, TOKEN_BUDGET_HARD_LIMIT,
  API_CALL_TIMEOUT_MS, MAX_RESULTS_DEFAULT, MAX_RESULTS_DETAILED,
  CSV_DELIMITER, CHARS_PER_TOKEN, AWS_DEFAULT_REGION, TIER_QUOTAS, FREE_TRIAL_DAYS,
} from "./constants.js";
export type { Tier } from "./constants.js";

export type { ToolResult, PaginationInfo, ToolError, DetailLevel } from "./types/index.js";

export { createAwsClients, ElastiCacheClient, RedshiftClient } from "./aws/client.js";
export type { AwsClientConfig, ElastiCacheClientConfig, RedshiftClientConfig } from "./aws/client.js";

export { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "./formatter/output.js";
export type { EnforceBudgetResult } from "./formatter/output.js";
export { ToolExecutionError, handleError, noDataError, validationError, validateRequiredString, validateRequiredStringArray } from "./formatter/errors.js";
export { sanitizeForOutput, sanitizePathSegments } from "./formatter/sanitize.js";

export { registerTool, handleRequest } from "./server.js";
export type { ToolHandler, ToolContext, HugrUser } from "./server.js";
