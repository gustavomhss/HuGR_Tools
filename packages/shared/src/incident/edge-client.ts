// Cloudflare Analytics client for incident tools (GraphQL httpRequestsAdaptiveGroups).
// Built on @hugr/kernel BaseHttpClient (retry + circuit breaker, global fetch).
// Read-only. Credentials arrive per request via the CF-API-TOKEN header (BYOK) — no env fallback.
import { BaseHttpClient } from "@hugr/kernel/http";
import { ToolExecutionError } from "@hugr/kernel/formatter";
import type { RetryPolicy } from "@hugr/kernel/http";
import { bucketCount, bucketIndex, bucketStarts } from "./stats.js";
import type { TimeWindow } from "./types.js";

export interface CloudflareEdgeConfig {
  apiToken: string;
  baseUrl?: string;
  retry?: RetryPolicy;
}

export interface EdgeQuery {
  zoneTag: string;
  window: TimeWindow;
  /** Path prefixes, e.g. ["/billing", "/checkout"]. Matched with clientRequestPath_like "<p>%". */
  paths?: string[] | undefined;
  hosts?: string[] | undefined;
}

export interface AdaptiveRow {
  count: number;
  avg?: { originResponseDurationMs?: number | null; edgeTimeToFirstByteMs?: number | null } | null;
  dimensions: { datetimeMinute: string; edgeResponseStatus: number; clientRequestPath?: string; clientRequestHTTPHost?: string };
}

export interface EdgeTimeline {
  bucketSec: number;
  starts: number[];
  requests: number[];
  err5xx: number[];
  err4xx: number[];
  /** 5xx / requests per bucket. */
  errRate: number[];
  /** Request-weighted avg origin response time (ms) per bucket. */
  originMs: number[];
  byPath: Record<string, { requests: number; err5xx: number; err4xx: number }>;
  byStatus: Record<string, number>;
  rows: number;
  /** true when the row limit was hit (finer filters needed). */
  truncated: boolean;
}

export const EDGE_ROW_LIMIT = 10_000;

const EDGE_QUERY = `query EdgeTimeline($zoneTag: string!, $filter: ZoneHttpRequestsAdaptiveGroupsFilter_InputObject!, $limit: uint64!) {
  viewer {
    zones(filter: { zoneTag: $zoneTag }) {
      httpRequestsAdaptiveGroups(limit: $limit, filter: $filter, orderBy: [datetimeMinute_ASC]) {
        count
        avg { originResponseDurationMs edgeTimeToFirstByteMs }
        dimensions { datetimeMinute edgeResponseStatus clientRequestPath clientRequestHTTPHost }
      }
    }
  }
}`;

export class CloudflareEdgeClient extends BaseHttpClient {
  constructor(cfg: CloudflareEdgeConfig) {
    if (!cfg.apiToken || cfg.apiToken.length < 10) {
      throw new ToolExecutionError("auth_failed", "Invalid CF-API-TOKEN: expected a valid Cloudflare API token.", "Send a Cloudflare token with Analytics:Read in the 'CF-API-TOKEN' header.");
    }
    super({
      baseUrl: cfg.baseUrl ?? "https://api.cloudflare.com/client/v4",
      headers: { Authorization: `Bearer ${cfg.apiToken}`, "Content-Type": "application/json" },
      retry: cfg.retry ?? { maxRetries: 1, baseDelayMs: 300 },
    });
  }

  async graphql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
    const res = await this.post<{ data: T | null; errors?: Array<{ message: string }> | null }>("/graphql", { body: { query, variables } });
    if (res.errors && res.errors.length) throw new Error(`Cloudflare GraphQL error: ${res.errors.map((e) => e.message).join("; ").slice(0, 200)}`);
    if (!res.data) throw new Error("Cloudflare GraphQL error: empty response");
    return res.data;
  }

  /** Per-bucket edge requests/5xx/4xx/origin latency for the given zone, paths and hosts. */
  async edgeTimeline(q: EdgeQuery, bucketSec: number): Promise<EdgeTimeline> {
    const filter: Record<string, unknown> = {
      datetime_geq: new Date(q.window.start * 1000).toISOString(),
      datetime_lt: new Date(q.window.end * 1000).toISOString(),
    };
    if (q.paths?.length) filter["OR"] = q.paths.map((p) => ({ clientRequestPath_like: `${p}%` }));
    if (q.hosts?.length) filter["clientRequestHTTPHost_in"] = q.hosts;
    const data = await this.graphql<{ viewer: { zones: Array<{ httpRequestsAdaptiveGroups: AdaptiveRow[] }> } }>(EDGE_QUERY, {
      zoneTag: q.zoneTag,
      filter,
      limit: EDGE_ROW_LIMIT,
    });
    const rows = data.viewer.zones[0]?.httpRequestsAdaptiveGroups ?? [];
    return aggregateEdgeRows(rows, q.window, bucketSec);
  }
}

export function aggregateEdgeRows(rows: AdaptiveRow[], w: TimeWindow, bucketSec: number): EdgeTimeline {
  const n = bucketCount(w, bucketSec);
  const zero = (): number[] => new Array<number>(n).fill(0);
  const requests = zero();
  const err5xx = zero();
  const err4xx = zero();
  const originWeighted = zero();
  const byPath: EdgeTimeline["byPath"] = {};
  const byStatus: Record<string, number> = {};
  for (const r of rows) {
    const ts = Math.floor(Date.parse(r.dimensions.datetimeMinute) / 1000);
    const i = bucketIndex(ts, w, bucketSec);
    if (i < 0) continue;
    const status = r.dimensions.edgeResponseStatus;
    const c = r.count;
    requests[i] = (requests[i] ?? 0) + c;
    originWeighted[i] = (originWeighted[i] ?? 0) + c * (r.avg?.originResponseDurationMs ?? 0);
    const path = normalizePath(r.dimensions.clientRequestPath ?? "*");
    const p = (byPath[path] ??= { requests: 0, err5xx: 0, err4xx: 0 });
    p.requests += c;
    if (status >= 500) {
      err5xx[i] = (err5xx[i] ?? 0) + c;
      p.err5xx += c;
    } else if (status >= 400) {
      err4xx[i] = (err4xx[i] ?? 0) + c;
      p.err4xx += c;
    }
    if (status >= 400) byStatus[String(status)] = (byStatus[String(status)] ?? 0) + c;
  }
  return {
    bucketSec,
    starts: bucketStarts(w, bucketSec),
    requests,
    err5xx,
    err4xx,
    errRate: err5xx.map((e, i) => ((requests[i] ?? 0) > 0 ? e / (requests[i] ?? 1) : 0)),
    originMs: originWeighted.map((o, i) => ((requests[i] ?? 0) > 0 ? o / (requests[i] ?? 1) : 0)),
    byPath,
    byStatus,
    rows: rows.length,
    truncated: rows.length >= EDGE_ROW_LIMIT,
  };
}

/** Collapse ids in paths so /billing/inv_123 and /billing/inv_456 group together. */
export function normalizePath(p: string): string {
  const path = p.split("?")[0] ?? p;
  return path
    .split("/")
    .map((seg) => (/^[0-9]+$/.test(seg) || /^[a-z]{2,5}_[A-Za-z0-9]{8,}$/.test(seg) || /^[0-9a-f-]{16,}$/i.test(seg) ? ":id" : seg))
    .join("/");
}
