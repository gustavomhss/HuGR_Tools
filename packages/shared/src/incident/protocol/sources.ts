// Cross-system signal sources (BYOK): Cloudflare edge analytics + Datadog APM.
// Built per request from the caller's own headers; when a header set is missing
// the source is null and the tool degrades with a named confidence penalty.

import { BaseHttpClient } from "@hugr/kernel/http";
import { DatadogClient } from "../../datadog/client.js";
import "../../datadog/methods.js";
import type { Point } from "./onset.js";

/** Request headers a worker must list in `providerHeaders` (and CORS) to enable the join. */
export const CROSS_SYSTEM_HEADERS = ["CF-API-TOKEN", "DD-API-KEY", "DD-APPLICATION-KEY", "DD-SITE"] as const;

// ─── Contracts (tests inject fakes via ctx.extras.incidentSources) ──────────

export interface EdgeSeries {
  total: Point[];
  edge5xx: Point[];
  /** Origin answered ≥500. */
  origin5xx: Point[];
  /** Edge answered ≥500 while origin did not (52x, WAF/Worker errors). */
  edgeOnly5xx: Point[];
  totalRequests: number;
  total5xx: number;
  byStatus: Record<string, number>;
  /** 5xx by Cloudflare colo / client country / path (top first). */
  top5xxColos: Array<{ key: string; count: number }>;
  top5xxCountries: Array<{ key: string; count: number }>;
  top5xxPaths: Array<{ key: string; count: number }>;
}

export interface RayHit {
  rayName: string;
  at: string;
  colo: string | null;
  country: string | null;
  path: string | null;
  edgeStatus: number | null;
  originStatus: number | null;
}

export interface EdgeSignalSource {
  statusSeries(q: { zoneTag: string; host?: string; since: number; until: number }): Promise<EdgeSeries>;
  rayLookup(q: { zoneTag: string; rayNames: string[]; since: number; until: number }): Promise<RayHit[]>;
}

export interface ApmSeries {
  errors: Point[];
  hits: Point[];
  totalErrors: number;
  totalHits: number;
  queries: { errors: string; hits: string };
}

export interface TraceHit {
  trace_id: string;
  service: string | null;
  resource: string | null;
  status_code: number | null;
  at: string | null;
}

export interface ApmSignalSource {
  errorSeries(q: { service: string; env?: string; since: number; until: number; errorQuery?: string; hitsQuery?: string }): Promise<ApmSeries>;
  findTraces(q: { query: string; since: number; until: number; limit?: number }): Promise<TraceHit[]>;
}

export interface IncidentSources {
  edge: EdgeSignalSource | null;
  apm: ApmSignalSource | null;
  /** Why a source is null (sanitized). */
  unavailable: Partial<Record<"edge" | "apm", string>>;
}

// ─── Cloudflare GraphQL Analytics ────────────────────────────────────────────

interface CfGroup {
  count: number;
  dimensions: Record<string, string | number | null | undefined>;
}
interface GqlResponse { data: { viewer: { zones: Array<Record<string, CfGroup[]>> } } | null; errors: Array<{ message: string }> | null }

const iso = (ms: number): string => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

/**
 * Cloudflare zone analytics via the GraphQL API, dataset httpRequestsAdaptiveGroups.
 * Docs: https://developers.cloudflare.com/analytics/graphql-api/
 */
export class CloudflareEdgeSource implements EdgeSignalSource {
  private readonly http: BaseHttpClient;
  constructor(apiToken: string, baseUrl = "https://api.cloudflare.com/client/v4") {
    this.http = new BaseHttpClient({
      baseUrl,
      headers: { Authorization: `Bearer ${apiToken}`, "Content-Type": "application/json" },
      timeoutMs: 8_000,
      retry: { maxRetries: 1 },
    });
  }

  private async groups(zoneTag: string, filter: Record<string, unknown>, dims: string[], limit: number, orderBy: string): Promise<CfGroup[]> {
    const query = `query HugrIncident($zoneTag: string, $filter: ZoneHttpRequestsAdaptiveGroupsFilter_InputObject) {
  viewer { zones(filter: { zoneTag: $zoneTag }) {
    g: httpRequestsAdaptiveGroups(limit: ${limit}, filter: $filter, orderBy: [${orderBy}]) { count dimensions { ${dims.join(" ")} } }
  } }
}`;
    const res = await this.http.post<GqlResponse>("/graphql", { body: { query, variables: { zoneTag, filter } } });
    if (res.errors && res.errors.length > 0) throw new Error("Cloudflare GraphQL error 400");
    return res.data?.viewer.zones[0]?.["g"] ?? [];
  }

  async statusSeries(q: { zoneTag: string; host?: string; since: number; until: number }): Promise<EdgeSeries> {
    const base: Record<string, unknown> = { datetime_geq: iso(q.since), datetime_leq: iso(q.until) };
    if (q.host) base["clientRequestHTTPHost"] = q.host;
    const [timeRows, breakdown] = await Promise.all([
      this.groups(q.zoneTag, base, ["datetimeMinute", "edgeResponseStatus", "originResponseStatus"], 10_000, "datetimeMinute_ASC"),
      this.groups(q.zoneTag, { ...base, edgeResponseStatus_geq: 500 }, ["coloCode", "clientCountryName", "clientRequestPath"], 500, "count_DESC"),
    ]);
    return aggregateEdge(timeRows, breakdown);
  }

  async rayLookup(q: { zoneTag: string; rayNames: string[]; since: number; until: number }): Promise<RayHit[]> {
    if (q.rayNames.length === 0) return [];
    const rows = await this.groups(
      q.zoneTag,
      { datetime_geq: iso(q.since), datetime_leq: iso(q.until), rayName_in: q.rayNames.slice(0, 50) },
      ["rayName", "datetimeMinute", "coloCode", "clientCountryName", "clientRequestPath", "edgeResponseStatus", "originResponseStatus"],
      100,
      "datetimeMinute_ASC",
    );
    return rows.map((r) => ({
      rayName: String(r.dimensions["rayName"] ?? ""),
      at: String(r.dimensions["datetimeMinute"] ?? ""),
      colo: str(r.dimensions["coloCode"]),
      country: str(r.dimensions["clientCountryName"]),
      path: str(r.dimensions["clientRequestPath"]),
      edgeStatus: num(r.dimensions["edgeResponseStatus"]),
      originStatus: num(r.dimensions["originResponseStatus"]),
    }));
  }
}

/** Pure aggregation of GraphQL groups into edge series (exported for tests). */
export function aggregateEdge(timeRows: CfGroup[], breakdown: CfGroup[]): EdgeSeries {
  const acc = new Map<number, { total: number; e5: number; o5: number; eo: number }>();
  const byStatus: Record<string, number> = {};
  let totalRequests = 0;
  let total5xx = 0;
  for (const r of timeRows) {
    const t = Date.parse(String(r.dimensions["datetimeMinute"] ?? ""));
    if (!Number.isFinite(t)) continue;
    const es = num(r.dimensions["edgeResponseStatus"]) ?? 0;
    const os = num(r.dimensions["originResponseStatus"]) ?? 0;
    const a = acc.get(t) ?? { total: 0, e5: 0, o5: 0, eo: 0 };
    a.total += r.count;
    if (es >= 500) { a.e5 += r.count; total5xx += r.count; }
    if (os >= 500) a.o5 += r.count;
    if (es >= 500 && os < 500) a.eo += r.count;
    acc.set(t, a);
    byStatus[String(es)] = (byStatus[String(es)] ?? 0) + r.count;
    totalRequests += r.count;
  }
  const sorted = [...acc.entries()].sort((x, y) => x[0] - y[0]);
  const top = (dim: string): Array<{ key: string; count: number }> => {
    const m = new Map<string, number>();
    for (const r of breakdown) {
      const k = str(r.dimensions[dim]) ?? "?";
      m.set(k, (m.get(k) ?? 0) + r.count);
    }
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([key, count]) => ({ key, count }));
  };
  return {
    total: sorted.map(([t, a]) => ({ t, v: a.total })),
    edge5xx: sorted.map(([t, a]) => ({ t, v: a.e5 })),
    origin5xx: sorted.map(([t, a]) => ({ t, v: a.o5 })),
    edgeOnly5xx: sorted.map(([t, a]) => ({ t, v: a.eo })),
    totalRequests,
    total5xx,
    byStatus,
    top5xxColos: top("coloCode"),
    top5xxCountries: top("clientCountryName"),
    top5xxPaths: top("clientRequestPath"),
  };
}

// ─── Datadog APM (reuses the shared DatadogClient) ───────────────────────────

type DdLike = Pick<DatadogClient, "queryMetrics" | "searchSpansAdvanced">;

/** Datadog metrics + spans search through the shared, circuit-broken DatadogClient. */
export class DatadogApmSource implements ApmSignalSource {
  constructor(private readonly dd: DdLike) {}

  async errorSeries(q: { service: string; env?: string; since: number; until: number; errorQuery?: string; hitsQuery?: string }): Promise<ApmSeries> {
    const scope = [`service:${metricTag(q.service)}`, ...(q.env ? [`env:${metricTag(q.env)}`] : [])].join(",");
    const errors = q.errorQuery ?? `sum:trace.http.request.errors{${scope}}.as_count()`;
    const hits = q.hitsQuery ?? `sum:trace.http.request.hits{${scope}}.as_count()`;
    const [e, h] = await Promise.all([
      this.dd.queryMetrics(errors, q.since, q.until),
      this.dd.queryMetrics(hits, q.since, q.until),
    ]);
    const es = pointlist(e);
    const hs = pointlist(h);
    return {
      errors: es,
      hits: hs,
      totalErrors: Math.round(es.reduce((a, p) => a + p.v, 0)),
      totalHits: Math.round(hs.reduce((a, p) => a + p.v, 0)),
      queries: { errors, hits },
    };
  }

  async findTraces(q: { query: string; since: number; until: number; limit?: number }): Promise<TraceHit[]> {
    // Docs: https://docs.datadoghq.com/api/latest/spans/#search-spans (request body is the JSON:API envelope)
    const raw = (await this.dd.searchSpansAdvanced({
      data: {
        type: "search_request",
        attributes: {
          filter: { query: q.query, from: new Date(q.since).toISOString(), to: new Date(q.until).toISOString() },
          page: { limit: Math.min(q.limit ?? 25, 100) },
          sort: "timestamp",
        },
      },
    })) as { data?: Array<{ attributes?: Record<string, unknown> }> };
    return (raw.data ?? []).map((d) => {
      const a = d.attributes ?? {};
      const inner = (a["attributes"] ?? {}) as Record<string, unknown>;
      const http = (inner["http"] ?? {}) as Record<string, unknown>;
      return {
        trace_id: String(a["trace_id"] ?? ""),
        service: str(a["service"]),
        resource: str(a["resource_name"] ?? a["resource"]),
        status_code: num(http["status_code"]),
        at: str(a["start_timestamp"] ?? a["timestamp"]),
      };
    }).filter((t) => t.trace_id !== "");
  }
}

function pointlist(raw: unknown): Point[] {
  const series = (raw as { series?: Array<{ pointlist?: Array<[number, number | null]> }> } | null)?.series ?? [];
  const m = new Map<number, number>();
  for (const s of series) {
    for (const [t, v] of s.pointlist ?? []) {
      if (typeof t !== "number" || typeof v !== "number" || !Number.isFinite(v)) continue;
      m.set(t, (m.get(t) ?? 0) + v);
    }
  }
  return [...m.entries()].sort((a, b) => a[0] - b[0]).map(([t, v]) => ({ t, v }));
}

// ─── Factory ────────────────────────────────────────────────────────────────

/**
 * Build cross-system sources for one request.
 * Precedence: `extras.incidentSources` (tests / host injection) → BYOK headers in
 * `user.extras.providerHeaders` (CF-API-TOKEN, DD-API-KEY + DD-APPLICATION-KEY [+ DD-SITE]).
 * @param user ctx.user (its `extras.providerHeaders` carries the BYOK headers)
 * @param extras ctx.extras
 * @returns sources (null when not configured) and sanitized reasons
 */
export function resolveIncidentSources(
  user: { extras?: Record<string, unknown> } | undefined,
  extras?: Record<string, unknown>,
): IncidentSources {
  const injected = extras?.["incidentSources"] as Partial<IncidentSources> | undefined;
  if (injected) return { edge: injected.edge ?? null, apm: injected.apm ?? null, unavailable: injected.unavailable ?? {} };
  const h = (user?.extras?.["providerHeaders"] ?? {}) as Record<string, string | undefined>;
  const out: IncidentSources = { edge: null, apm: null, unavailable: {} };
  const cf = h["CF-API-TOKEN"];
  if (cf && cf.length >= 10) out.edge = new CloudflareEdgeSource(cf);
  else out.unavailable.edge = "CF-API-TOKEN header not supplied";
  const ddKey = h["DD-API-KEY"];
  const ddApp = h["DD-APPLICATION-KEY"];
  if (ddKey && ddApp) {
    try {
      out.apm = new DatadogApmSource(new DatadogClient({ apiKey: ddKey, appKey: ddApp, site: h["DD-SITE"] || undefined }));
    } catch {
      out.unavailable.apm = "DD-API-KEY / DD-APPLICATION-KEY have an invalid format";
    }
  } else {
    out.unavailable.apm = "DD-API-KEY and DD-APPLICATION-KEY headers not supplied";
  }
  return out;
}

/** Datadog metric tag values allow [A-Za-z0-9_.:/-]; everything else is replaced so input cannot alter the query. */
export function metricTag(v: string): string {
  return v.toLowerCase().replace(/[^a-z0-9_.:/-]/g, "_").slice(0, 200);
}

function str(v: unknown): string | null {
  return v === undefined || v === null || v === "" ? null : String(v);
}
function num(v: unknown): number | null {
  const n = typeof v === "number" ? v : Number(v);
  return v === undefined || v === null || v === "" || !Number.isFinite(n) ? null : n;
}
