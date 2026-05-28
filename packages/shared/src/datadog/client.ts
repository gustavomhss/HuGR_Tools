// SS-005: Datadog API client — custom fetch, read-only (INV-S001)
// No write endpoints. No SDK (too heavy for Workers).
// POST is used only for search/aggregate (read-only operations).

import { API_CALL_TIMEOUT_MS } from "../constants.js";
import { withRetry } from "./retry.js";
import { CircuitBreaker } from "./circuitBreaker.js";

const DD_API_BASE_DEFAULT = "https://api.datadoghq.com/api";

export interface DatadogClientConfig {
  apiKey: string;  // 32 hex
  appKey: string;  // 40 hex
  site?: string;   // e.g. "us5.datadoghq.com" — defaults to "api.datadoghq.com"
}

export class DatadogClient {
  private circuitBreaker = new CircuitBreaker();
  private apiBase: string;

  constructor(private config: DatadogClientConfig) {
    validateApiKeyFormat(config.apiKey, config.appKey);
    // Derive API base from site (e.g. "us5.datadoghq.com" → "https://api.us5.datadoghq.com/api")
    this.apiBase = config.site
      ? `https://api.${config.site}/api`
      : DD_API_BASE_DEFAULT;
  }

  private async get<T>(path: string, params?: Record<string, string>): Promise<T> {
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
    });
  }

  private async post<T>(path: string, body: Record<string, unknown>): Promise<T> {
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
    });
  }

  // --- Metrics API ---
  async queryMetrics(query: string, from: number, to: number): Promise<unknown> {
    return this.get("/v1/query", {
      query,
      from: String(Math.floor(from / 1000)),
      to: String(Math.floor(to / 1000)),
    });
  }

  // --- Events API ---
  async searchEvents(
    filter: string,
    from: number,
    to: number,
  ): Promise<unknown> {
    // Use v1 Events API — v2 /events/search has compatibility issues on some sites
    // Extract simple key:value tags from the filter (ignore OR/AND/parentheses)
    const tags = filter
      .replace(/\(.*?\)/g, "") // strip parenthesized expressions
      .split(/\s+/)
      .filter((t) => /^\w[\w.-]*:\S+$/.test(t))
      .join(",");
    return this.get("/v1/events", {
      start: String(Math.floor(from / 1000)),
      end: String(Math.floor(to / 1000)),
      ...(tags ? { tags } : {}),
    });
  }

  // --- Monitors API ---
  async getMonitors(tags?: string): Promise<unknown> {
    const params: Record<string, string> = {};
    if (tags) params["monitor_tags"] = tags;
    return this.get("/v1/monitor", params);
  }

  // --- SLOs API ---
  async getSLOs(ids?: string): Promise<unknown> {
    const params: Record<string, string> = {};
    if (ids) params["ids"] = ids;
    return this.get("/v1/slo", params);
  }

  // --- Spans/Traces API ---
  async querySpans(
    filter: string,
    from: number,
    to: number,
  ): Promise<unknown> {
    return this.get("/v2/spans/events/search", {
      "filter[query]": filter,
      "filter[from]": new Date(from).toISOString(),
      "filter[to]": new Date(to).toISOString(),
      "page[limit]": "50",
    });
  }

  // --- Logs API ---
  async searchLogs(
    filter: string,
    from: number,
    to: number,
  ): Promise<unknown> {
    return this.get("/v2/logs/events/search", {
      "filter[query]": filter,
      "filter[from]": new Date(from).toISOString(),
      "filter[to]": new Date(to).toISOString(),
      "page[limit]": "50",
    });
  }

  // --- Service Catalog API ---
  async getServiceCatalog(): Promise<unknown> {
    return this.get("/v2/services/definitions");
  }

  // --- Incidents API ---
  async getIncidents(filter?: string): Promise<unknown> {
    const params: Record<string, string> = {};
    if (filter) params["filter"] = filter;
    return this.get("/v2/incidents", params);
  }

  // --- DORA Metrics API ---
  async getDORAMetrics(
    service: string,
    from: number,
    to: number,
  ): Promise<unknown> {
    return this.get("/v2/dora/deployment_frequency", {
      "filter[service]": service,
      "filter[from]": new Date(from).toISOString(),
      "filter[to]": new Date(to).toISOString(),
    });
  }

  // --- Usage Metering API ---
  async getUsageMetering(
    from: number,
    to: number,
  ): Promise<unknown> {
    return this.get("/v2/usage/hourly_usage", {
      "filter[timestamp][start]": new Date(from).toISOString(),
      "filter[timestamp][end]": new Date(to).toISOString(),
      "filter[product_families]": "all",
    });
  }

  // ========================================
  // Phase 2: APM Methods (7 new)
  // ========================================

  async getApmServices(env: string): Promise<unknown> {
    return this.get("/v2/apm/services", {
      "filter[env]": env,
    });
  }

  async searchSpansAdvanced(body: Record<string, unknown>): Promise<unknown> {
    return this.post("/v2/spans/events/search", body);
  }

  async aggregateSpans(body: Record<string, unknown>): Promise<unknown> {
    return this.post("/v2/spans/analytics/aggregate", body);
  }

  async listSpansMetrics(): Promise<unknown> {
    return this.get("/v2/apm/config/metrics");
  }

  async getSpansMetric(id: string): Promise<unknown> {
    return this.get(`/v2/apm/config/metrics/${encodeURIComponent(id)}`);
  }

  async listRetentionFilters(): Promise<unknown> {
    return this.get("/v2/apm/config/retention-filters");
  }

  async getRetentionFilter(id: string): Promise<unknown> {
    return this.get(`/v2/apm/config/retention-filters/${encodeURIComponent(id)}`);
  }

  // ========================================
  // Phase 2: Logs Methods (21 new)
  // ========================================

  async searchLogsAdvanced(body: Record<string, unknown>): Promise<unknown> {
    return this.post("/v2/logs/events/search", body);
  }

  async aggregateLogs(body: Record<string, unknown>): Promise<unknown> {
    return this.post("/v2/logs/analytics/aggregate", body);
  }

  async getLogArchiveOrder(): Promise<unknown> {
    return this.get("/v2/logs/config/archive-order");
  }

  async listLogArchives(): Promise<unknown> {
    return this.get("/v2/logs/config/archives");
  }

  async getLogArchive(id: string): Promise<unknown> {
    return this.get(`/v2/logs/config/archives/${encodeURIComponent(id)}`);
  }

  async listLogArchiveRoles(archiveId: string): Promise<unknown> {
    return this.get(`/v2/logs/config/archives/${encodeURIComponent(archiveId)}/readers`);
  }

  async listLogMetrics(): Promise<unknown> {
    return this.get("/v2/logs/config/metrics");
  }

  async getLogMetric(id: string): Promise<unknown> {
    return this.get(`/v2/logs/config/metrics/${encodeURIComponent(id)}`);
  }

  async listLogCustomDestinations(): Promise<unknown> {
    return this.get("/v2/logs/config/custom-destinations");
  }

  async getLogCustomDestination(id: string): Promise<unknown> {
    return this.get(`/v2/logs/config/custom-destinations/${encodeURIComponent(id)}`);
  }

  async listLogRestrictionQueries(): Promise<unknown> {
    return this.get("/v2/logs/config/restriction_queries");
  }

  async getLogRestrictionQuery(id: string): Promise<unknown> {
    return this.get(`/v2/logs/config/restriction_queries/${encodeURIComponent(id)}`);
  }

  async listLogRestrictionQueryRoles(restrictionQueryId: string): Promise<unknown> {
    return this.get(`/v2/logs/config/restriction_queries/${encodeURIComponent(restrictionQueryId)}/roles`);
  }

  async getLogRoleRestrictionQuery(roleId: string): Promise<unknown> {
    return this.get(`/v2/logs/config/restriction_queries/role/${encodeURIComponent(roleId)}`);
  }

  async getLogUserRestrictionQueries(userId: string): Promise<unknown> {
    return this.get(`/v2/logs/config/restriction_queries/user/${encodeURIComponent(userId)}`);
  }

  // Logs v1 endpoints
  async getLogIndexOrder(): Promise<unknown> {
    return this.get("/v1/logs/config/index-order");
  }

  async listLogIndexes(): Promise<unknown> {
    return this.get("/v1/logs/config/indexes");
  }

  async getLogIndex(name: string): Promise<unknown> {
    return this.get(`/v1/logs/config/indexes/${encodeURIComponent(name)}`);
  }

  async getLogPipelineOrder(): Promise<unknown> {
    return this.get("/v1/logs/config/pipeline-order");
  }

  async listLogPipelines(): Promise<unknown> {
    return this.get("/v1/logs/config/pipelines");
  }

  async getLogPipeline(id: string): Promise<unknown> {
    return this.get(`/v1/logs/config/pipelines/${encodeURIComponent(id)}`);
  }

  // ========================================
  // Phase 2: Monitors + SLO Methods (22 new)
  // ========================================

  async searchMonitors(query?: string, page?: number, perPage?: number): Promise<unknown> {
    const params: Record<string, string> = {};
    if (query) params["query"] = query;
    if (page !== undefined) params["page"] = String(page);
    if (perPage !== undefined) params["per_page"] = String(perPage);
    return this.get("/v1/monitor/search", params);
  }

  async searchMonitorGroups(query: string, page?: number, perPage?: number): Promise<unknown> {
    const params: Record<string, string> = { query };
    if (page !== undefined) params["page"] = String(page);
    if (perPage !== undefined) params["per_page"] = String(perPage);
    return this.get("/v1/monitor/groups/search", params);
  }

  async getMonitor(id: number): Promise<unknown> {
    return this.get(`/v1/monitor/${encodeURIComponent(String(id))}`);
  }

  async checkCanDeleteMonitor(ids: number[]): Promise<unknown> {
    return this.get("/v1/monitor/can_delete", {
      monitor_ids: ids.join(","),
    });
  }

  async listMonitorNotificationRules(): Promise<unknown> {
    return this.get("/v2/monitor/notification/rules");
  }

  async getMonitorNotificationRule(id: string): Promise<unknown> {
    return this.get(`/v2/monitor/notification/rules/${encodeURIComponent(id)}`);
  }

  async listMonitorConfigPolicies(): Promise<unknown> {
    return this.get("/v2/monitor/config_policies");
  }

  async getMonitorConfigPolicy(id: string): Promise<unknown> {
    return this.get(`/v2/monitor/config_policies/${encodeURIComponent(id)}`);
  }

  async listMonitorTemplates(): Promise<unknown> {
    return this.get("/v2/monitor/templates");
  }

  async getMonitorTemplate(id: string): Promise<unknown> {
    return this.get(`/v2/monitor/templates/${encodeURIComponent(id)}`);
  }

  async listDowntimes(currentOnly?: boolean): Promise<unknown> {
    const params: Record<string, string> = {};
    if (currentOnly !== undefined) params["current_only"] = String(currentOnly);
    return this.get("/v2/downtime", params);
  }

  async getDowntime(id: string): Promise<unknown> {
    return this.get(`/v2/downtime/${encodeURIComponent(id)}`);
  }

  async searchSLOs(query?: string, page?: number, perPage?: number): Promise<unknown> {
    const params: Record<string, string> = {};
    if (query) params["query"] = query;
    if (page !== undefined) params["page[number]"] = String(page);
    if (perPage !== undefined) params["page[size]"] = String(perPage);
    return this.get("/v1/slo/search", params);
  }

  async getSLO(id: string): Promise<unknown> {
    return this.get(`/v1/slo/${encodeURIComponent(id)}`);
  }

  async getSLOHistory(id: string, from: number, to: number): Promise<unknown> {
    return this.get(`/v1/slo/${encodeURIComponent(id)}/history`, {
      from_ts: String(Math.floor(from / 1000)),
      to_ts: String(Math.floor(to / 1000)),
    });
  }

  async getSLOStatus(id: string, from: number, to: number): Promise<unknown> {
    return this.get(`/v2/slo/${encodeURIComponent(id)}/status`, {
      from_ts: String(Math.floor(from / 1000)),
      to_ts: String(Math.floor(to / 1000)),
    });
  }

  async checkCanDeleteSLO(ids: string): Promise<unknown> {
    return this.get("/v1/slo/can_delete", { ids });
  }

  async listSLOCorrections(offset?: number, limit?: number): Promise<unknown> {
    const params: Record<string, string> = {};
    if (offset !== undefined) params["offset"] = String(offset);
    if (limit !== undefined) params["limit"] = String(limit);
    return this.get("/v1/slo/correction", params);
  }

  async getSLOCorrection(id: string): Promise<unknown> {
    return this.get(`/v1/slo/correction/${encodeURIComponent(id)}`);
  }

  async getSLOCorrections(sloId: string): Promise<unknown> {
    return this.get(`/v1/slo/${encodeURIComponent(sloId)}/corrections`);
  }

  async getMonitorDowntimes(monitorId: number): Promise<unknown> {
    return this.get("/v2/downtime", {
      "filter[monitor_id]": String(monitorId),
    });
  }

  // SLO Reports API (private beta)
  async getSLOReportStatus(reportId: string): Promise<unknown> {
    return this.get(`/v2/slo/report/${encodeURIComponent(reportId)}/status`);
  }

  // ========================================
  // Phase 2: Dashboards Methods (9 new)
  // ========================================

  // filter[shared] and filter[deleted] are MUTUALLY EXCLUSIVE per Datadog docs.
  // Options object avoids positional boolean ambiguity.
  async listDashboards(options?: {
    filterShared?: boolean;
    filterDeleted?: boolean;
    count?: number;
    start?: number;
  }): Promise<unknown> {
    const params: Record<string, string> = {};
    if (options?.filterShared !== undefined) params["filter[shared]"] = String(options.filterShared);
    if (options?.filterDeleted !== undefined) params["filter[deleted]"] = String(options.filterDeleted);
    if (options?.count !== undefined) params["count"] = String(options.count);
    if (options?.start !== undefined) params["start"] = String(options.start);
    return this.get("/v1/dashboard", params);
  }

  async getDashboard(id: string): Promise<unknown> {
    return this.get(`/v1/dashboard/${encodeURIComponent(id)}`);
  }

  async getSharedDashboard(token: string): Promise<unknown> {
    return this.get(`/v1/dashboard/public/${encodeURIComponent(token)}`);
  }

  async getSharedDashboardInvites(token: string, pageSize?: number, pageNumber?: number): Promise<unknown> {
    const params: Record<string, string> = {};
    if (pageSize !== undefined) params["page_size"] = String(pageSize);
    if (pageNumber !== undefined) params["page_number"] = String(pageNumber);
    return this.get(`/v1/dashboard/public/${encodeURIComponent(token)}/invitations`, params);
  }

  async listDashboardLists(): Promise<unknown> {
    return this.get("/v1/dashboard/lists/manual");
  }

  async getDashboardList(id: number): Promise<unknown> {
    return this.get(`/v1/dashboard/lists/manual/${encodeURIComponent(String(id))}`);
  }

  async getDashboardListItems(listId: number): Promise<unknown> {
    return this.get(`/v2/dashboard/lists/manual/${encodeURIComponent(String(listId))}/dashboards`);
  }

  async listEmbeds(): Promise<unknown> {
    return this.get("/v1/graph/embed");
  }

  async getEmbed(id: string): Promise<unknown> {
    return this.get(`/v1/graph/embed/${encodeURIComponent(id)}`);
  }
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
