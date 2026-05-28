// @hugr/aws-security — MCP server for AWS GuardDuty + SecurityHub + WAF + Inspector + KMS + SecretsManager
// Entry point

// Constants
export {
  MCP_SERVER_NAME,
  MCP_SERVER_VERSION,
  TOKEN_BUDGET_CONCISE,
  TOKEN_BUDGET_DETAILED,
  TOKEN_BUDGET_HARD_LIMIT,
  API_CALL_TIMEOUT_MS,
  MAX_RESULTS_DEFAULT,
  MAX_RESULTS_DETAILED,
  CSV_DELIMITER,
  CHARS_PER_TOKEN,
  AWS_DEFAULT_REGION,
  TIER_QUOTAS,
  FREE_TRIAL_DAYS,
  SEVERITY_ORDER,
} from "./constants.js";
export type { Tier } from "./constants.js";

// Types
export type {
  ToolResult,
  PaginationInfo,
  ToolError,
  DetailLevel,
} from "./types/index.js";

// AWS clients
export {
  createGuardDutyClient,
  createSecurityHubClient,
  createWafClient,
  createInspectorClient,
  createKmsClient,
  createSecretsClient,
  GuardDutyClient,
  SecurityHubClient,
  WAFV2Client,
  Inspector2Client,
  KMSClient,
  SecretsManagerClient,
} from "./aws/client.js";
export type {
  AwsClientConfig,
  GuardDutyClientConfig,
  SecurityHubClientConfig,
  WAFV2ClientConfig,
  Inspector2ClientConfig,
  KMSClientConfig,
  SecretsManagerClientConfig,
} from "./aws/client.js";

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
  validationError,
  validateRequiredString,
  validateRequiredStringArray,
} from "./formatter/errors.js";

// Sanitize
export {
  sanitizeForOutput,
  sanitizePathSegments,
} from "./formatter/sanitize.js";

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
