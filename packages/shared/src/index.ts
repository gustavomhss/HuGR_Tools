// @hugr-datadog/shared — common infrastructure for all HuGR Datadog servers

// Types
export type {
  User,
  Subscription,
  Tier,
  ToolResult,
  ToolError,
  PaginationInfo,
  DetailLevel,
  Environment,
  ServiceInfo,
  ChangeEvent,
  SpanData,
  MetricData,
  QuotaState,
  UserPrefs,
  CachedData,
  DatadogApiName,
} from "./types/index.js";

// Constants
export {
  TIER_QUOTAS,
  STRIPE_CACHE_TTL_MS,
  API_CALL_TIMEOUT_MS,
  TEMPORAL_CORRELATION_WINDOW_MS,
  TOKEN_BUDGET_DETAILED,
  CONCLUSION_FILTER_WORDS,
  MCP_SERVER_NAME,
  MCP_SERVER_VERSION,
} from "./constants.js";

// Datadog client (methods.ts side-effect import registers all API methods on DatadogClient.prototype)
import "./datadog/methods.js";
export { DatadogClient } from "./datadog/client.js";
export type { DatadogClientConfig } from "./datadog/client.js";

// Datadog resilience
export { withRetry } from "./datadog/retry.js";
export { CircuitBreaker, sharedCircuitBreaker } from "./datadog/circuitBreaker.js";
export { RateLimitManager } from "./datadog/rateLimitManager.js";

// Middleware
export { authenticate } from "./middleware/auth.js";
export { checkSubscription, clearSubscriptionCache } from "./middleware/payment.js";
export { checkRateLimit } from "./middleware/rateLimit.js";

// Formatter
export { formatCSV, formatYAML, enforceTokenBudget, getTokenBudget, getMaxResults } from "./formatter/output.js";
export { handleError, ToolExecutionError, noDataError, validationError } from "./formatter/errors.js";
export { IdResolver } from "./formatter/idResolver.js";

// Correlator
export { correlateByTimestamp, findTemporalCorrelations } from "./correlator/temporal.js";
export type { TimestampedEvent } from "./correlator/temporal.js";
export { validateHints } from "./correlator/hintFilter.js";

// Cache
export { CacheStore } from "./cache/durableObjects.js";

// AWS shared utilities
export { resolveMaxPages } from "./aws/pagination.js";

// Datadog query escaping
export { escapeQueryValue, escapeQueryFilter } from "./datadog/queryEscape.js";
