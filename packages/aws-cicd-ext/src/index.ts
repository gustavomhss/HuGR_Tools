// @hugr/aws-cicd-ext — MCP server for AWS CodeDeploy + CodeCommit + CodeArtifact + Proton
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
} from "./constants.js";
export type { Tier } from "./constants.js";

// Types
export type {
  ToolResult,
  PaginationInfo,
  ToolError,
  DetailLevel,
} from "./types/index.js";

// AWS adapter
export {
  createCodeArtifactClient,
  createCodeCommitClient,
  createCodeDeployClient,
  createProtonClient,
  createAwsCicdExtProvider,
  CodeartifactClient,
  CodeCommitClient,
  CodeDeployClient,
  ProtonClient,
} from "./adapter/client.js";
export type { AwsClientConfig, AwsCicdExtProvider } from "./adapter/client.js";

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
  server,
  handleRequest,
  listTools,
} from "./server.js";
