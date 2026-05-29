// SS-005 methods: API method groups mixed into DatadogClient.prototype
// Called from packages that import DatadogClient to register all domain methods.

import { DatadogClient, type DatadogClientHttp } from "./client.js";

// Helper alias for brevity
type C = DatadogClientHttp;

// ========================================
// Phase 1: Core Methods
// ========================================

const coreMethods = {
  queryMetrics(this: C, query: string, from: number, to: number): Promise<unknown> {
    return this._get("/v1/query", {
      query,
      from: String(Math.floor(from / 1000)),
      to: String(Math.floor(to / 1000)),
    });
  },

  searchEvents(this: C, filter: string, from: number, to: number): Promise<unknown> {
    const tags = filter
      .replace(/\(.*?\)/g, "")
      .split(/\s+/)
      .filter((t) => /^\w[\w.-]*:\S+$/.test(t))
      .join(",");
    return this._get("/v1/events", {
      start: String(Math.floor(from / 1000)),
      end: String(Math.floor(to / 1000)),
      ...(tags ? { tags } : {}),
    });
  },

  getMonitors(this: C, tags?: string): Promise<unknown> {
    const params: Record<string, string> = {};
    if (tags) params["monitor_tags"] = tags;
    return this._get("/v1/monitor", params);
  },

  getSLOs(this: C, ids?: string): Promise<unknown> {
    const params: Record<string, string> = {};
    if (ids) params["ids"] = ids;
    return this._get("/v1/slo", params);
  },

  querySpans(this: C, filter: string, from: number, to: number): Promise<unknown> {
    return this._get("/v2/spans/events/search", {
      "filter[query]": filter,
      "filter[from]": new Date(from).toISOString(),
      "filter[to]": new Date(to).toISOString(),
      "page[limit]": "50",
    });
  },

  searchLogs(this: C, filter: string, from: number, to: number): Promise<unknown> {
    return this._get("/v2/logs/events/search", {
      "filter[query]": filter,
      "filter[from]": new Date(from).toISOString(),
      "filter[to]": new Date(to).toISOString(),
      "page[limit]": "50",
    });
  },

  getServiceCatalog(this: C): Promise<unknown> {
    return this._get("/v2/services/definitions");
  },

  getIncidents(this: C, filter?: string): Promise<unknown> {
    const params: Record<string, string> = {};
    if (filter) params["filter"] = filter;
    return this._get("/v2/incidents", params);
  },

  getDORAMetrics(this: C, service: string, from: number, to: number): Promise<unknown> {
    return this._get("/v2/dora/deployment_frequency", {
      "filter[service]": service,
      "filter[from]": new Date(from).toISOString(),
      "filter[to]": new Date(to).toISOString(),
    });
  },

  getUsageMetering(this: C, from: number, to: number): Promise<unknown> {
    return this._get("/v2/usage/hourly_usage", {
      "filter[timestamp][start]": new Date(from).toISOString(),
      "filter[timestamp][end]": new Date(to).toISOString(),
      "filter[product_families]": "all",
    });
  },
};

// ========================================
// Phase 2: APM Methods
// ========================================

const apmMethods = {
  getApmServices(this: C, env: string): Promise<unknown> {
    return this._get("/v2/apm/services", { "filter[env]": env });
  },
  searchSpansAdvanced(this: C, body: Record<string, unknown>): Promise<unknown> {
    return this._post("/v2/spans/events/search", body);
  },
  aggregateSpans(this: C, body: Record<string, unknown>): Promise<unknown> {
    return this._post("/v2/spans/analytics/aggregate", body);
  },
  listSpansMetrics(this: C): Promise<unknown> {
    return this._get("/v2/apm/config/metrics");
  },
  getSpansMetric(this: C, id: string): Promise<unknown> {
    return this._get(`/v2/apm/config/metrics/${encodeURIComponent(id)}`);
  },
  listRetentionFilters(this: C): Promise<unknown> {
    return this._get("/v2/apm/config/retention-filters");
  },
  getRetentionFilter(this: C, id: string): Promise<unknown> {
    return this._get(`/v2/apm/config/retention-filters/${encodeURIComponent(id)}`);
  },
};

// ========================================
// Phase 2: Logs Methods
// ========================================

const logsMethods = {
  searchLogsAdvanced(this: C, body: Record<string, unknown>): Promise<unknown> {
    return this._post("/v2/logs/events/search", body);
  },
  aggregateLogs(this: C, body: Record<string, unknown>): Promise<unknown> {
    return this._post("/v2/logs/analytics/aggregate", body);
  },
  getLogArchiveOrder(this: C): Promise<unknown> { return this._get("/v2/logs/config/archive-order"); },
  listLogArchives(this: C): Promise<unknown> { return this._get("/v2/logs/config/archives"); },
  getLogArchive(this: C, id: string): Promise<unknown> { return this._get(`/v2/logs/config/archives/${encodeURIComponent(id)}`); },
  listLogArchiveRoles(this: C, archiveId: string): Promise<unknown> { return this._get(`/v2/logs/config/archives/${encodeURIComponent(archiveId)}/readers`); },
  listLogMetrics(this: C): Promise<unknown> { return this._get("/v2/logs/config/metrics"); },
  getLogMetric(this: C, id: string): Promise<unknown> { return this._get(`/v2/logs/config/metrics/${encodeURIComponent(id)}`); },
  listLogCustomDestinations(this: C): Promise<unknown> { return this._get("/v2/logs/config/custom-destinations"); },
  getLogCustomDestination(this: C, id: string): Promise<unknown> { return this._get(`/v2/logs/config/custom-destinations/${encodeURIComponent(id)}`); },
  listLogRestrictionQueries(this: C): Promise<unknown> { return this._get("/v2/logs/config/restriction_queries"); },
  getLogRestrictionQuery(this: C, id: string): Promise<unknown> { return this._get(`/v2/logs/config/restriction_queries/${encodeURIComponent(id)}`); },
  listLogRestrictionQueryRoles(this: C, rqId: string): Promise<unknown> { return this._get(`/v2/logs/config/restriction_queries/${encodeURIComponent(rqId)}/roles`); },
  getLogRoleRestrictionQuery(this: C, roleId: string): Promise<unknown> { return this._get(`/v2/logs/config/restriction_queries/role/${encodeURIComponent(roleId)}`); },
  getLogUserRestrictionQueries(this: C, userId: string): Promise<unknown> { return this._get(`/v2/logs/config/restriction_queries/user/${encodeURIComponent(userId)}`); },
  getLogIndexOrder(this: C): Promise<unknown> { return this._get("/v1/logs/config/index-order"); },
  listLogIndexes(this: C): Promise<unknown> { return this._get("/v1/logs/config/indexes"); },
  getLogIndex(this: C, name: string): Promise<unknown> { return this._get(`/v1/logs/config/indexes/${encodeURIComponent(name)}`); },
  getLogPipelineOrder(this: C): Promise<unknown> { return this._get("/v1/logs/config/pipeline-order"); },
  listLogPipelines(this: C): Promise<unknown> { return this._get("/v1/logs/config/pipelines"); },
  getLogPipeline(this: C, id: string): Promise<unknown> { return this._get(`/v1/logs/config/pipelines/${encodeURIComponent(id)}`); },
};

// ========================================
// Phase 2: Monitors + SLO Methods
// ========================================

const monitorSloMethods = {
  searchMonitors(this: C, query?: string, page?: number, perPage?: number): Promise<unknown> {
    const params: Record<string, string> = {};
    if (query) params["query"] = query;
    if (page !== undefined) params["page"] = String(page);
    if (perPage !== undefined) params["per_page"] = String(perPage);
    return this._get("/v1/monitor/search", params);
  },
  searchMonitorGroups(this: C, query: string, page?: number, perPage?: number): Promise<unknown> {
    const params: Record<string, string> = { query };
    if (page !== undefined) params["page"] = String(page);
    if (perPage !== undefined) params["per_page"] = String(perPage);
    return this._get("/v1/monitor/groups/search", params);
  },
  getMonitor(this: C, id: number): Promise<unknown> { return this._get(`/v1/monitor/${encodeURIComponent(String(id))}`); },
  checkCanDeleteMonitor(this: C, ids: number[]): Promise<unknown> { return this._get("/v1/monitor/can_delete", { monitor_ids: ids.join(",") }); },
  listMonitorNotificationRules(this: C): Promise<unknown> { return this._get("/v2/monitor/notification/rules"); },
  getMonitorNotificationRule(this: C, id: string): Promise<unknown> { return this._get(`/v2/monitor/notification/rules/${encodeURIComponent(id)}`); },
  listMonitorConfigPolicies(this: C): Promise<unknown> { return this._get("/v2/monitor/config_policies"); },
  getMonitorConfigPolicy(this: C, id: string): Promise<unknown> { return this._get(`/v2/monitor/config_policies/${encodeURIComponent(id)}`); },
  listMonitorTemplates(this: C): Promise<unknown> { return this._get("/v2/monitor/templates"); },
  getMonitorTemplate(this: C, id: string): Promise<unknown> { return this._get(`/v2/monitor/templates/${encodeURIComponent(id)}`); },
  listDowntimes(this: C, currentOnly?: boolean): Promise<unknown> {
    const params: Record<string, string> = {};
    if (currentOnly !== undefined) params["current_only"] = String(currentOnly);
    return this._get("/v2/downtime", params);
  },
  getDowntime(this: C, id: string): Promise<unknown> { return this._get(`/v2/downtime/${encodeURIComponent(id)}`); },
  searchSLOs(this: C, query?: string, page?: number, perPage?: number): Promise<unknown> {
    const params: Record<string, string> = {};
    if (query) params["query"] = query;
    if (page !== undefined) params["page[number]"] = String(page);
    if (perPage !== undefined) params["page[size]"] = String(perPage);
    return this._get("/v1/slo/search", params);
  },
  getSLO(this: C, id: string): Promise<unknown> { return this._get(`/v1/slo/${encodeURIComponent(id)}`); },
  getSLOHistory(this: C, id: string, from: number, to: number): Promise<unknown> {
    return this._get(`/v1/slo/${encodeURIComponent(id)}/history`, {
      from_ts: String(Math.floor(from / 1000)),
      to_ts: String(Math.floor(to / 1000)),
    });
  },
  getSLOStatus(this: C, id: string, from: number, to: number): Promise<unknown> {
    return this._get(`/v2/slo/${encodeURIComponent(id)}/status`, {
      from_ts: String(Math.floor(from / 1000)),
      to_ts: String(Math.floor(to / 1000)),
    });
  },
  checkCanDeleteSLO(this: C, ids: string): Promise<unknown> { return this._get("/v1/slo/can_delete", { ids }); },
  listSLOCorrections(this: C, offset?: number, limit?: number): Promise<unknown> {
    const params: Record<string, string> = {};
    if (offset !== undefined) params["offset"] = String(offset);
    if (limit !== undefined) params["limit"] = String(limit);
    return this._get("/v1/slo/correction", params);
  },
  getSLOCorrection(this: C, id: string): Promise<unknown> { return this._get(`/v1/slo/correction/${encodeURIComponent(id)}`); },
  getSLOCorrections(this: C, sloId: string): Promise<unknown> { return this._get(`/v1/slo/${encodeURIComponent(sloId)}/corrections`); },
  getMonitorDowntimes(this: C, monitorId: number): Promise<unknown> { return this._get("/v2/downtime", { "filter[monitor_id]": String(monitorId) }); },
  getSLOReportStatus(this: C, reportId: string): Promise<unknown> { return this._get(`/v2/slo/report/${encodeURIComponent(reportId)}/status`); },
};

// ========================================
// Phase 2: Dashboards Methods
// ========================================

const dashboardMethods = {
  listDashboards(this: C, options?: { filterShared?: boolean; filterDeleted?: boolean; count?: number; start?: number }): Promise<unknown> {
    const params: Record<string, string> = {};
    if (options?.filterShared !== undefined) params["filter[shared]"] = String(options.filterShared);
    if (options?.filterDeleted !== undefined) params["filter[deleted]"] = String(options.filterDeleted);
    if (options?.count !== undefined) params["count"] = String(options.count);
    if (options?.start !== undefined) params["start"] = String(options.start);
    return this._get("/v1/dashboard", params);
  },
  getDashboard(this: C, id: string): Promise<unknown> { return this._get(`/v1/dashboard/${encodeURIComponent(id)}`); },
  getSharedDashboard(this: C, token: string): Promise<unknown> { return this._get(`/v1/dashboard/public/${encodeURIComponent(token)}`); },
  getSharedDashboardInvites(this: C, token: string, pageSize?: number, pageNumber?: number): Promise<unknown> {
    const params: Record<string, string> = {};
    if (pageSize !== undefined) params["page_size"] = String(pageSize);
    if (pageNumber !== undefined) params["page_number"] = String(pageNumber);
    return this._get(`/v1/dashboard/public/${encodeURIComponent(token)}/invitations`, params);
  },
  listDashboardLists(this: C): Promise<unknown> { return this._get("/v1/dashboard/lists/manual"); },
  getDashboardList(this: C, id: number): Promise<unknown> { return this._get(`/v1/dashboard/lists/manual/${encodeURIComponent(String(id))}`); },
  getDashboardListItems(this: C, listId: number): Promise<unknown> { return this._get(`/v2/dashboard/lists/manual/${encodeURIComponent(String(listId))}/dashboards`); },
  listEmbeds(this: C): Promise<unknown> { return this._get("/v1/graph/embed"); },
  getEmbed(this: C, id: string): Promise<unknown> { return this._get(`/v1/graph/embed/${encodeURIComponent(id)}`); },
};

// Apply all method groups to DatadogClient.prototype
Object.assign(
  DatadogClient.prototype,
  coreMethods,
  apmMethods,
  logsMethods,
  monitorSloMethods,
  dashboardMethods,
);

// Named export so consumers (especially tree-shaking-aware transformers like
// vitest's oxc) keep this module in the graph instead of dropping it as a
// dead side-effect-only import.
export const METHODS_REGISTERED = true;
