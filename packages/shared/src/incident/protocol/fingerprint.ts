// Incident memory — a stable fingerprint of the signal shape, matched against
// past incidents so the on-call sees "seen 3× before, fixed by X".
// Storage is pluggable: per-isolate memory by default, a Workers KV binding
// (env.HUGR_INCIDENT_MEMORY) when present. Memory is best-effort and never throws.

export interface FingerprintSignals {
  tool: string;
  error_class?: string | null;
  route?: string | null;
  /** status class → share, e.g. { "5xx": 0.8, "2xx": 0.2 } */
  status_mix?: Record<string, number> | null;
  /** Where it broke: "edge" | "origin" | "app" | "database" | "infra" | ... */
  locus?: string | null;
  service?: string | null;
  extra?: Record<string, string | null | undefined>;
}

export interface NormalizedSignals {
  error_class: string;
  route: string;
  status_mix: Record<string, number>;
  locus: string;
  service: string;
  extra: Record<string, string>;
}

export interface FingerprintRecord {
  hash: string;
  tool: string;
  signals: NormalizedSignals;
  verdict: string;
  resolution?: string;
  first_seen: string;
  last_seen: string;
  occurrences: number;
}

export interface FingerprintMatch {
  hash: string;
  similarity: number;
  verdict: string;
  resolution?: string;
  last_seen: string;
  occurrences: number;
  exact: boolean;
}

export interface MemoryResult {
  fingerprint: string | null;
  seen_before: boolean;
  matches: FingerprintMatch[];
  store: "kv" | "memory" | "unavailable";
}

/** Minimal store contract (async so KV / D1 / DO backends fit). */
export interface FingerprintStore {
  readonly kind: "kv" | "memory";
  list(tool: string): Promise<FingerprintRecord[]>;
  put(rec: FingerprintRecord): Promise<void>;
}

/** The subset of Workers KV we use — lets tests pass a plain object. */
export interface KvLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, opts?: { expirationTtl?: number }): Promise<void>;
}

/** Collapse ids/uuids/hex/numbers/emails so /users/123 ≡ /users/456. */
export function normalizeRoute(route: string | null | undefined): string {
  if (!route) return "";
  let r = route.trim().toLowerCase();
  const m = /^https?:\/\/[^/]+(\/[^?#]*)?/.exec(r);
  if (m) r = m[1] ?? "/";
  r = r.split(/[?#]/)[0] ?? r;
  return r
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, ":uuid")
    .replace(/\/[0-9a-f]{16,}(?=\/|$)/g, "/:hex")
    .replace(/\/\d+(?=\/|$)/g, "/:id")
    .replace(/[^/@]+@[^/]+/g, ":email")
    .replace(/\/+$/, "") || "/";
}

/** Strip volatile parts (numbers, quoted values, addresses) from an error class/message. */
export function normalizeErrorClass(e: string | null | undefined): string {
  if (!e) return "";
  return e.toLowerCase()
    .replace(/0x[0-9a-f]+/g, "")
    .replace(/['"`][^'"`]*['"`]/g, "'…'")
    .replace(/\d+/g, "#")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

/** HTTP status counts → status-class shares. */
export function statusMixFromCounts(counts: Record<string, number>): Record<string, number> {
  const cls: Record<string, number> = {};
  let total = 0;
  for (const [code, n] of Object.entries(counts)) {
    if (!Number.isFinite(n) || n <= 0) continue;
    const c = Number(code);
    const key = Number.isFinite(c) && c >= 100 ? `${Math.floor(c / 100)}xx` : code;
    cls[key] = (cls[key] ?? 0) + n;
    total += n;
  }
  if (total === 0) return {};
  return Object.fromEntries(Object.entries(cls).map(([k, v]) => [k, v / total]));
}

/** Normalize signals so jitter (ids, 3% mix changes) does not change the hash. */
export function normalizeSignals(s: FingerprintSignals): NormalizedSignals {
  const mix: Record<string, number> = {};
  for (const [k, v] of Object.entries(s.status_mix ?? {})) {
    const rounded = Math.round(v * 10) / 10;
    if (rounded > 0) mix[k] = rounded;
  }
  const extra: Record<string, string> = {};
  for (const [k, v] of Object.entries(s.extra ?? {})) if (v) extra[k] = String(v).toLowerCase();
  return {
    error_class: normalizeErrorClass(s.error_class),
    route: normalizeRoute(s.route),
    status_mix: Object.fromEntries(Object.entries(mix).sort(([a], [b]) => a.localeCompare(b))),
    locus: (s.locus ?? "").toLowerCase(),
    service: (s.service ?? "").toLowerCase(),
    extra: Object.fromEntries(Object.entries(extra).sort(([a], [b]) => a.localeCompare(b))),
  };
}

/** FNV-1a 64-bit over the canonical JSON — sync, dependency-free, Workers-safe. */
export function fingerprintHash(tool: string, n: NormalizedSignals): string {
  const s = `${tool}|${JSON.stringify(n)}`;
  let h = 0xcbf29ce484222325n;
  for (let i = 0; i < s.length; i++) {
    h ^= BigInt(s.charCodeAt(i));
    h = (h * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return h.toString(16).padStart(16, "0");
}

function cosine(a: Record<string, number>, b: Record<string, number>): number {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  let dot = 0, na = 0, nb = 0;
  for (const k of keys) {
    const x = a[k] ?? 0, y = b[k] ?? 0;
    dot += x * y; na += x * x; nb += y * y;
  }
  if (na === 0 || nb === 0) return na === nb ? 1 : 0;
  return dot / Math.sqrt(na * nb);
}

function tokenJaccard(a: string, b: string): number {
  if (a === b) return 1;
  const ta = new Set(a.split(/[\s/._:'…#-]+/).filter(Boolean));
  const tb = new Set(b.split(/[\s/._:'…#-]+/).filter(Boolean));
  if (ta.size === 0 && tb.size === 0) return 1;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter++;
  return inter / (ta.size + tb.size - inter);
}

/** Weighted similarity: error 0.35, route 0.2, status mix 0.2, locus 0.15, service 0.05, extra 0.05. */
export function similarity(a: NormalizedSignals, b: NormalizedSignals): number {
  const keys = new Set([...Object.keys(a.extra), ...Object.keys(b.extra)]);
  let eq = 0;
  for (const k of keys) if (a.extra[k] === b.extra[k]) eq++;
  const extraSim = keys.size ? eq / keys.size : 1;
  return Math.round((
    0.35 * tokenJaccard(a.error_class, b.error_class) +
    0.2 * tokenJaccard(a.route, b.route) +
    0.2 * cosine(a.status_mix, b.status_mix) +
    0.15 * (a.locus === b.locus ? 1 : 0) +
    0.05 * (a.service === b.service ? 1 : 0) +
    0.05 * extraSim
  ) * 100) / 100;
}

export class InMemoryFingerprintStore implements FingerprintStore {
  readonly kind = "memory" as const;
  private readonly records = new Map<string, FingerprintRecord>();
  private readonly maxPerTool: number;
  constructor(seed: FingerprintRecord[] = [], maxPerTool = 500) {
    this.maxPerTool = maxPerTool;
    for (const r of seed) this.records.set(`${r.tool}:${r.hash}`, r);
  }
  async list(tool: string): Promise<FingerprintRecord[]> {
    return [...this.records.values()].filter((r) => r.tool === tool);
  }
  async put(rec: FingerprintRecord): Promise<void> {
    this.records.set(`${rec.tool}:${rec.hash}`, rec);
    const mine = [...this.records.values()].filter((r) => r.tool === rec.tool);
    if (mine.length > this.maxPerTool) {
      const oldest = mine.sort((x, y) => x.last_seen.localeCompare(y.last_seen))[0]!;
      this.records.delete(`${oldest.tool}:${oldest.hash}`);
    }
  }
}

/** One JSON document per tool in KV (bounded to 200 records, 90-day TTL). */
export class KvFingerprintStore implements FingerprintStore {
  readonly kind = "kv" as const;
  constructor(private readonly kv: KvLike, private readonly prefix = "hugr:incident-memory:") {}
  async list(tool: string): Promise<FingerprintRecord[]> {
    const raw = await this.kv.get(this.prefix + tool);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as FingerprintRecord[]) : [];
  }
  async put(rec: FingerprintRecord): Promise<void> {
    const all = (await this.list(rec.tool)).filter((r) => r.hash !== rec.hash);
    all.push(rec);
    const bounded = all.sort((x, y) => y.last_seen.localeCompare(x.last_seen)).slice(0, 200);
    await this.kv.put(this.prefix + rec.tool, JSON.stringify(bounded), { expirationTtl: 90 * 86_400 });
  }
}

const isolateStore = new InMemoryFingerprintStore();

/**
 * Pick the store: an explicit one (tests), a KV binding at env.HUGR_INCIDENT_MEMORY, else per-isolate memory.
 */
export function resolveFingerprintStore(env?: Record<string, unknown>, explicit?: FingerprintStore): FingerprintStore {
  if (explicit) return explicit;
  const kv = env?.["HUGR_INCIDENT_MEMORY"] as Partial<KvLike> | undefined;
  if (kv && typeof kv.get === "function" && typeof kv.put === "function") return new KvFingerprintStore(kv as KvLike);
  return isolateStore;
}

/**
 * Fingerprint the current signals, return similar past incidents for the same tool,
 * then persist the current one. Best-effort: storage errors yield `store: "unavailable"`.
 * @param signals current incident shape
 * @param verdict one-line verdict remembered alongside the fingerprint
 * @param opts store, clock instant, min similarity (default 0.6)
 */
export async function rememberAndMatch(
  signals: FingerprintSignals,
  verdict: string,
  opts: { store: FingerprintStore; nowIso: string; minSimilarity?: number; resolution?: string },
): Promise<MemoryResult> {
  const n = normalizeSignals(signals);
  const hash = fingerprintHash(signals.tool, n);
  try {
    const past = await opts.store.list(signals.tool);
    const min = opts.minSimilarity ?? 0.6;
    const matches = past
      .map((r) => ({ r, sim: r.hash === hash ? 1 : similarity(n, r.signals) }))
      .filter((x) => x.sim >= min)
      .sort((a, b) => b.sim - a.sim || b.r.last_seen.localeCompare(a.r.last_seen))
      .slice(0, 3)
      .map(({ r, sim }): FingerprintMatch => ({
        hash: r.hash, similarity: sim, verdict: r.verdict, resolution: r.resolution,
        last_seen: r.last_seen, occurrences: r.occurrences, exact: r.hash === hash,
      }));
    const prev = past.find((r) => r.hash === hash);
    await opts.store.put(prev
      ? { ...prev, verdict, resolution: opts.resolution ?? prev.resolution, last_seen: opts.nowIso, occurrences: prev.occurrences + 1 }
      : { hash, tool: signals.tool, signals: n, verdict, resolution: opts.resolution, first_seen: opts.nowIso, last_seen: opts.nowIso, occurrences: 1 });
    return { fingerprint: hash, seen_before: matches.length > 0, matches, store: opts.store.kind };
  } catch {
    return { fingerprint: hash, seen_before: false, matches: [], store: "unavailable" };
  }
}
