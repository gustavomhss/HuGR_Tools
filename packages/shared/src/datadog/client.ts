// SS-005: Datadog API client — custom fetch, read-only (INV-S001)
// No write endpoints. No SDK (too heavy for Workers).
// POST is used only for search/aggregate (read-only operations).

import { API_CALL_TIMEOUT_MS } from "../constants.js";
import { withRetry, type RetryOptions } from "./retry.js";
import { CircuitBreaker, sharedCircuitBreaker } from "./circuitBreaker.js";

const DD_API_BASE_DEFAULT = "https://api.datadoghq.com/api";

export interface DatadogClientConfig {
  apiKey: string;  // 32 hex
  appKey: string;  // 40 hex
  site?: string;   // e.g. "us5.datadoghq.com" — defaults to "api.datadoghq.com"
  /**
   * Optional retry overrides forwarded to withRetry on every _get/_post call.
   * Primary use case: tests inject `delay: async () => {}` to skip backoff
   * waits when exercising retryable error paths (BUG-2 fix).
   */
  retry?: RetryOptions;
  /**
   * Optional CircuitBreaker instance.  Defaults to `sharedCircuitBreaker` — a
   * module-level singleton so cross-request failure isolation actually works.
   * Override with `new CircuitBreaker()` in tests or isolated contexts.
   */
  circuitBreaker?: CircuitBreaker;
}

// Internal interface for methods mixin to access HTTP primitives
export interface DatadogClientHttp {
  _get<T>(path: string, params?: Record<string, string>): Promise<T>;
  _post<T>(path: string, body: Record<string, unknown>): Promise<T>;
}

export class DatadogClient implements DatadogClientHttp {
  private circuitBreaker: CircuitBreaker;
  private apiBase: string;

  constructor(private config: DatadogClientConfig) {
    validateApiKeyFormat(config.apiKey, config.appKey);
    // Use injected breaker when provided; otherwise fall back to the module-level
    // singleton so that failures accumulate across requests (F8 fix).
    this.circuitBreaker = config.circuitBreaker ?? sharedCircuitBreaker;
    // Derive API base from site (e.g. "us5.datadoghq.com" → "https://api.us5.datadoghq.com/api")
    this.apiBase = config.site
      ? `https://api.${config.site}/api`
      : DD_API_BASE_DEFAULT;
  }

  async _get<T>(path: string, params?: Record<string, string>): Promise<T> {
    const url = new URL(`${this.apiBase}${path}`);
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        url.searchParams.set(k, v);
      }
    }

    const endpoint = path.split("?")[0]!;
    if (this.circuitBreaker.isOpen(endpoint)) {
      throw new Error(`Circuit breaker open for ${endpoint}. Retry later.`);
    }

    return withRetry(async () => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), API_CALL_TIMEOUT_MS);

      try {
        const res = await fetch(url.toString(), {
          method: "GET",
          headers: {
            "DD-API-KEY": this.config.apiKey,
            "DD-APPLICATION-KEY": this.config.appKey,
            "Content-Type": "application/json",
          },
          signal: controller.signal,
        });

        if (!res.ok) {
          this.circuitBreaker.recordFailure(endpoint);
          throw new Error(`Datadog API ${res.status}: ${res.statusText} (${path})`);
        }

        this.circuitBreaker.recordSuccess(endpoint);
        return (await res.json()) as T;
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") {
          this.circuitBreaker.recordFailure(endpoint);
          throw new Error(`Timeout after ${API_CALL_TIMEOUT_MS}ms (${path})`);
        }
        throw error;
      } finally {
        clearTimeout(timeout);
      }
    }, this.config.retry);
  }

  async _post<T>(path: string, body: Record<string, unknown>): Promise<T> {
    const url = new URL(`${this.apiBase}${path}`);

    const endpoint = path.split("?")[0]!;
    if (this.circuitBreaker.isOpen(endpoint)) {
      throw new Error(`Circuit breaker open for ${endpoint}. Retry later.`);
    }

    return withRetry(async () => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), API_CALL_TIMEOUT_MS);

      try {
        const res = await fetch(url.toString(), {
          method: "POST",
          headers: {
            "DD-API-KEY": this.config.apiKey,
            "DD-APPLICATION-KEY": this.config.appKey,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body),
          signal: controller.signal,
        });

        if (!res.ok) {
          this.circuitBreaker.recordFailure(endpoint);
          throw new Error(`Datadog API ${res.status}: ${res.statusText} (${path})`);
        }

        this.circuitBreaker.recordSuccess(endpoint);
        return (await res.json()) as T;
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") {
          this.circuitBreaker.recordFailure(endpoint);
          throw new Error(`Timeout after ${API_CALL_TIMEOUT_MS}ms (${path})`);
        }
        throw error;
      } finally {
        clearTimeout(timeout);
      }
    }, this.config.retry);
  }

}

// Declaration merging: domain methods live on DatadogClient.prototype via
// methods.ts's Object.assign. They're declared here as an interface so TS
// type-checks them WITHOUT emitting Object.defineProperty stubs in the
// constructor (which would shadow the prototype methods).
export interface DatadogClient {
  queryMetrics(query: string, from: number, to: number): Promise<unknown>;
  searchEvents(filter: string, from: number, to: number): Promise<unknown>;
  getMonitors(tags?: string): Promise<unknown>;
  getSLOs(ids?: string): Promise<unknown>;
  querySpans(filter: string, from: number, to: number): Promise<unknown>;
  searchLogs(filter: string, from: number, to: number): Promise<unknown>;
  getServiceCatalog(): Promise<unknown>;
  getIncidents(filter?: string): Promise<unknown>;
  getDORAMetrics(service: string, from: number, to: number): Promise<unknown>;
  getUsageMetering(from: number, to: number): Promise<unknown>;
  getApmServices(env: string): Promise<unknown>;
  searchSpansAdvanced(body: Record<string, unknown>): Promise<unknown>;
  aggregateSpans(body: Record<string, unknown>): Promise<unknown>;
  listSpansMetrics(): Promise<unknown>;
  getSpansMetric(id: string): Promise<unknown>;
  listRetentionFilters(): Promise<unknown>;
  getRetentionFilter(id: string): Promise<unknown>;
  searchLogsAdvanced(body: Record<string, unknown>): Promise<unknown>;
  aggregateLogs(body: Record<string, unknown>): Promise<unknown>;
  getLogArchiveOrder(): Promise<unknown>;
  listLogArchives(): Promise<unknown>;
  getLogArchive(id: string): Promise<unknown>;
  listLogArchiveRoles(archiveId: string): Promise<unknown>;
  listLogMetrics(): Promise<unknown>;
  getLogMetric(id: string): Promise<unknown>;
  listLogCustomDestinations(): Promise<unknown>;
  getLogCustomDestination(id: string): Promise<unknown>;
  listLogRestrictionQueries(): Promise<unknown>;
  getLogRestrictionQuery(id: string): Promise<unknown>;
  listLogRestrictionQueryRoles(restrictionQueryId: string): Promise<unknown>;
  getLogRoleRestrictionQuery(roleId: string): Promise<unknown>;
  getLogUserRestrictionQueries(userId: string): Promise<unknown>;
  getLogIndexOrder(): Promise<unknown>;
  listLogIndexes(): Promise<unknown>;
  getLogIndex(name: string): Promise<unknown>;
  getLogPipelineOrder(): Promise<unknown>;
  listLogPipelines(): Promise<unknown>;
  getLogPipeline(id: string): Promise<unknown>;
  searchMonitors(query?: string, page?: number, perPage?: number): Promise<unknown>;
  searchMonitorGroups(query: string, page?: number, perPage?: number): Promise<unknown>;
  getMonitor(id: number): Promise<unknown>;
  checkCanDeleteMonitor(ids: number[]): Promise<unknown>;
  listMonitorNotificationRules(): Promise<unknown>;
  getMonitorNotificationRule(id: string): Promise<unknown>;
  listMonitorConfigPolicies(): Promise<unknown>;
  getMonitorConfigPolicy(id: string): Promise<unknown>;
  listMonitorTemplates(): Promise<unknown>;
  getMonitorTemplate(id: string): Promise<unknown>;
  listDowntimes(currentOnly?: boolean): Promise<unknown>;
  getDowntime(id: string): Promise<unknown>;
  searchSLOs(query?: string, page?: number, perPage?: number): Promise<unknown>;
  getSLO(id: string): Promise<unknown>;
  getSLOHistory(id: string, from: number, to: number): Promise<unknown>;
  getSLOStatus(id: string, from: number, to: number): Promise<unknown>;
  checkCanDeleteSLO(ids: string): Promise<unknown>;
  listSLOCorrections(offset?: number, limit?: number): Promise<unknown>;
  getSLOCorrection(id: string): Promise<unknown>;
  getSLOCorrections(sloId: string): Promise<unknown>;
  getMonitorDowntimes(monitorId: number): Promise<unknown>;
  getSLOReportStatus(reportId: string): Promise<unknown>;
  listDashboards(options?: { filterShared?: boolean; filterDeleted?: boolean; count?: number; start?: number }): Promise<unknown>;
  getDashboard(id: string): Promise<unknown>;
  getSharedDashboard(token: string): Promise<unknown>;
  getSharedDashboardInvites(token: string, pageSize?: number, pageNumber?: number): Promise<unknown>;
  listDashboardLists(): Promise<unknown>;
  getDashboardList(id: number): Promise<unknown>;
  getDashboardListItems(listId: number): Promise<unknown>;
  listEmbeds(): Promise<unknown>;
  getEmbed(id: string): Promise<unknown>;
}


// --- Key format validation (RF-SEC-002) ---

function validateApiKeyFormat(apiKey: string, appKey: string): void {
  if (!/^[0-9a-f]{32}$/i.test(apiKey)) {
    throw new Error("Invalid DD-API-KEY format: expected 32 hex characters");
  }
  if (!/^[0-9a-f]{40}$/i.test(appKey)) {
    throw new Error("Invalid DD-APP-KEY format: expected 40 hex characters");
  }
}
