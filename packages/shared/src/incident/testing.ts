// Test helpers: route-based fetch mock (install with vi.stubGlobal("fetch", mock)) + Cloudflare/Datadog/Stripe payload builders.
// Only imported from *.test.ts files; never from tool handlers.
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface MockRoute {
  /** Substring or regex matched against "METHOD url". */
  match: string | RegExp;
  status?: number;
  body: unknown | ((url: string, init?: RequestInit) => unknown);
}

export interface MockFetch extends FetchLike {
  calls: Array<{ method: string; url: string; body?: string }>;
}

export function mockFetch(routes: MockRoute[]): MockFetch {
  const calls: MockFetch["calls"] = [];
  const fn = (async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? init.body : undefined;
    calls.push({ method, url, ...(body !== undefined ? { body } : {}) });
    const key = `${method} ${decodeURIComponent(url)}`;
    const route = routes.find((r) => (typeof r.match === "string" ? key.includes(r.match) : r.match.test(key)));
    if (!route) return new Response(JSON.stringify({ error: { message: `no mock for ${key}` } }), { status: 404 });
    const payload = typeof route.body === "function" ? (route.body as (u: string, i?: RequestInit) => unknown)(url, init) : route.body;
    return new Response(JSON.stringify(payload), { status: route.status ?? 200, headers: { "content-type": "application/json" } });
  }) as MockFetch;
  fn.calls = calls;
  return fn;
}

/** Build httpRequestsAdaptiveGroups rows. */
export function cfRows(rows: Array<{ ts: number; status: number; count: number; path?: string; originMs?: number }>): unknown {
  return {
    data: {
      viewer: {
        zones: [
          {
            httpRequestsAdaptiveGroups: rows.map((r) => ({
              count: r.count,
              avg: { originResponseDurationMs: r.originMs ?? 120, edgeTimeToFirstByteMs: 50 },
              dimensions: {
                datetimeMinute: new Date(r.ts * 1000).toISOString(),
                edgeResponseStatus: r.status,
                clientRequestPath: r.path ?? "/billing/pay",
                clientRequestHTTPHost: "app.example.com",
              },
            })),
          },
        ],
      },
    },
    errors: null,
  };
}

/** Steady traffic every `stepSec` across [start,end) with a 5xx burst in [burstStart, burstEnd). */
export function cfTraffic(opts: {
  start: number;
  end: number;
  stepSec: number;
  okPerStep: number;
  baseErr?: number;
  burst?: { start: number; end: number; errors: number; status?: number };
  path?: string;
  originMs?: number;
  burstOriginMs?: number;
}): unknown {
  const rows: Array<{ ts: number; status: number; count: number; path?: string; originMs?: number }> = [];
  for (let t = opts.start; t < opts.end; t += opts.stepSec) {
    const inBurst = opts.burst && t >= opts.burst.start && t < opts.burst.end;
    const om = inBurst ? (opts.burstOriginMs ?? opts.originMs ?? 120) : (opts.originMs ?? 120);
    rows.push({ ts: t, status: 200, count: opts.okPerStep, ...(opts.path ? { path: opts.path } : {}), originMs: om });
    const err = inBurst ? (opts.burst?.errors ?? 0) : (opts.baseErr ?? 0);
    if (err > 0) rows.push({ ts: t, status: inBurst ? (opts.burst?.status ?? 502) : 500, count: err, ...(opts.path ? { path: opts.path } : {}), originMs: om });
  }
  return cfRows(rows);
}

/** Datadog v1 query response with one series. */
export function ddSeries(points: Array<[number, number]>): unknown {
  return { status: "ok", series: [{ metric: "trace.errors", scope: "service:billing", pointlist: points.map(([s, v]) => [s * 1000, v]) }] };
}

export interface FakeStripeEvent {
  id?: string;
  type: string;
  created: number;
  pending_webhooks?: number;
  object: Record<string, unknown>;
}

/** Route answering GET /v1/events with type / types[] / created[gte|lt] / delivery_success filtering. */
export function stripeEventsRoute(events: FakeStripeEvent[]): MockRoute {
  return {
    match: /GET https:\/\/api\.stripe\.com\/v1\/events/,
    body: (url: string) => {
      const u = new URL(url);
      const type = u.searchParams.get("type");
      const types = [...u.searchParams.entries()].filter(([k]) => /^types\[\d*\]$/.test(k)).map(([, v]) => v);
      const gte = Number(u.searchParams.get("created[gte]") ?? 0);
      const lt = Number(u.searchParams.get("created[lt]") ?? Number.MAX_SAFE_INTEGER);
      const ds = u.searchParams.get("delivery_success");
      const data = events
        .filter((e) => (type ? e.type === type : types.length ? types.includes(e.type) : true))
        .filter((e) => e.created >= gte && e.created < lt)
        .filter((e) => (ds === "false" ? (e.pending_webhooks ?? 0) > 0 : true))
        .sort((a, b) => b.created - a.created)
        .map((e, i) => ({ id: e.id ?? `evt_${e.type}_${e.created}_${i}`, type: e.type, created: e.created, pending_webhooks: e.pending_webhooks ?? 0, livemode: true, data: { object: e.object } }));
      return { object: "list", data, has_more: false };
    },
  };
}

/** Route answering a Stripe list endpoint with created[gte|lt] filtering over fixed objects. */
export function stripeListRoute(path: string, objects: Array<Record<string, unknown> & { created: number }>): MockRoute {
  return {
    match: new RegExp(`GET https://api\\.stripe\\.com${path.replace(/\//g, "\\/")}(\\?|$)`),
    body: (url: string) => {
      const u = new URL(url);
      const gte = Number(u.searchParams.get("created[gte]") ?? 0);
      const lt = Number(u.searchParams.get("created[lt]") ?? Number.MAX_SAFE_INTEGER);
      return { object: "list", data: objects.filter((o) => o.created >= gte && o.created < lt), has_more: false };
    },
  };
}
