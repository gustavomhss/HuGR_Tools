// Memory: persist each run's metrics + finding keys so the next run reports
// deltas, new/resolved items, an EWMA baseline and first-seen timestamps.
// Pluggable: in-process (default), Cloudflare KV binding, or a file store
// (Node / stdio) built on an injected fs-like object so this module stays
// runtime-neutral (no node: imports).

import type { DegradedTracker } from "./degraded.js";
import type { MemoryBlock } from "./types.js";

export interface MemoryRecord {
  v: 1;
  tool: string;
  key: string;
  run_at: string;
  runs_seen: number;
  metrics: Record<string, number>;
  baseline: Record<string, number>;
  items: string[];
  /** item → ISO timestamp when this tool first observed it. */
  first_seen: Record<string, string>;
}

export interface MemoryStore {
  readonly kind: string;
  get(key: string): Promise<MemoryRecord | null>;
  put(key: string, record: MemoryRecord): Promise<void>;
}

export class InMemoryMemoryStore implements MemoryStore {
  readonly kind = "in-process";
  private readonly map = new Map<string, MemoryRecord>();
  constructor(private readonly maxEntries = 1_000) {}
  async get(key: string): Promise<MemoryRecord | null> {
    const rec = this.map.get(key);
    return rec ? structuredClone(rec) : null;
  }
  async put(key: string, record: MemoryRecord): Promise<void> {
    this.map.delete(key);
    this.map.set(key, structuredClone(record));
    while (this.map.size > this.maxEntries) {
      const oldest = this.map.keys().next().value;
      if (oldest === undefined) break;
      this.map.delete(oldest);
    }
  }
}

/** Minimal Cloudflare KV surface (KVNamespace satisfies it). */
export interface KvLike {
  get(key: string, type: "text"): Promise<string | null>;
  put(key: string, value: string, opts?: { expirationTtl?: number }): Promise<void>;
}

export class KvMemoryStore implements MemoryStore {
  readonly kind = "kv";
  constructor(private readonly kv: KvLike, private readonly ttlSeconds = 90 * 24 * 3600) {}
  async get(key: string): Promise<MemoryRecord | null> {
    const raw = await this.kv.get(key, "text");
    return raw ? parseRecord(raw) : null;
  }
  async put(key: string, record: MemoryRecord): Promise<void> {
    await this.kv.put(key, JSON.stringify(record), { expirationTtl: this.ttlSeconds });
  }
}

/** Subset of node:fs/promises used by FileMemoryStore (inject `await import("node:fs/promises")`). */
export interface FsLike {
  readFile(path: string, encoding: "utf8"): Promise<string>;
  writeFile(path: string, data: string, encoding: "utf8"): Promise<void>;
  mkdir(path: string, opts: { recursive: true }): Promise<unknown>;
  rename(from: string, to: string): Promise<void>;
}

export class FileMemoryStore implements MemoryStore {
  readonly kind = "file";
  constructor(private readonly dir: string, private readonly fs: FsLike) {}
  private pathFor(key: string): string {
    return `${this.dir.replace(/\/+$/, "")}/${key.replace(/[^A-Za-z0-9._-]/g, "_")}.json`;
  }
  async get(key: string): Promise<MemoryRecord | null> {
    try {
      return parseRecord(await this.fs.readFile(this.pathFor(key), "utf8"));
    } catch (err) {
      if ((err as { code?: string }).code === "ENOENT") return null;
      throw err;
    }
  }
  async put(key: string, record: MemoryRecord): Promise<void> {
    await this.fs.mkdir(this.dir, { recursive: true });
    const target = this.pathFor(key);
    const tmp = `${target}.${Date.now()}.tmp`;
    await this.fs.writeFile(tmp, JSON.stringify(record, null, 2), "utf8");
    await this.fs.rename(tmp, target); // atomic replace
  }
}

function parseRecord(raw: string): MemoryRecord | null {
  const parsed = JSON.parse(raw) as Partial<MemoryRecord>;
  if (parsed?.v !== 1 || typeof parsed.key !== "string") return null;
  return {
    v: 1,
    tool: String(parsed.tool ?? ""),
    key: parsed.key,
    run_at: String(parsed.run_at ?? ""),
    runs_seen: Number(parsed.runs_seen ?? 0),
    metrics: parsed.metrics ?? {},
    baseline: parsed.baseline ?? {},
    items: parsed.items ?? [],
    first_seen: parsed.first_seen ?? {},
  };
}

/** Process-wide default (per isolate on Workers; per process on Node). */
export const processMemoryStore = new InMemoryMemoryStore();

function isStore(v: unknown): v is MemoryStore {
  return !!v && typeof (v as MemoryStore).get === "function" && typeof (v as MemoryStore).put === "function" && typeof (v as MemoryStore).kind === "string";
}
function isKv(v: unknown): v is KvLike {
  return !!v && typeof (v as KvLike).get === "function" && typeof (v as KvLike).put === "function";
}

/**
 * Resolve the memory store for a request.
 * Order: explicit override → env.HUGR_MEMORY_STORE (a MemoryStore object) →
 * env.HUGR_MEMORY_KV (KV binding) → process-wide in-memory store.
 * @param env host env passed through ToolContext.env
 * @param override explicit store (tests / embedding hosts)
 * @returns the store to use; never throws
 */
export function resolveMemoryStore(env?: Record<string, unknown>, override?: MemoryStore): MemoryStore {
  if (override) return override;
  const explicit = env?.["HUGR_MEMORY_STORE"];
  if (isStore(explicit)) return explicit;
  const kv = env?.["HUGR_MEMORY_KV"];
  if (isKv(kv)) return new KvMemoryStore(kv);
  return processMemoryStore;
}

/** Stable key: hugr:<tool>:<part>:<part>… (parts sanitized, missing parts → "_"). */
export function memoryKey(tool: string, ...parts: Array<string | undefined | null>): string {
  return ["hugr", tool, ...parts.map((p) => (p ? String(p).replace(/[^A-Za-z0-9._:/-]/g, "_").slice(0, 128) : "_"))].join(":");
}

export interface RecallInput {
  tool: string;
  key: string;
  nowIso: string;
  metrics: Record<string, number>;
  items: string[];
  /** Metric whose movement defines the trend. */
  primaryMetric: string;
  /** true when a larger primary metric is worse (risk score, findings count). */
  higherIsWorse: boolean;
  /** Metrics folded into an EWMA baseline (alpha 0.3). */
  baselineMetrics?: string[];
  /** Relative change under which the trend is "stable" (default 2%). */
  stableBand?: number;
}

export interface RecallResult {
  block: MemoryBlock;
  previous: MemoryRecord | null;
  firstSeen: Record<string, string>;
}

const EWMA_ALPHA = 0.3;

/**
 * Read the previous record (for tools that need the baseline *before* classifying).
 * @returns record (or null) and whether the read succeeded; failures become a degraded entry
 */
export async function loadPrevious(store: MemoryStore, key: string, tracker: DegradedTracker): Promise<{ record: MemoryRecord | null; ok: boolean }> {
  try {
    return { record: await store.get(key), ok: true };
  } catch (err) {
    tracker.skip("memory", "store_error", `memory read failed: ${String((err as Error)?.message ?? err)}`, "no deltas or baseline vs previous run", 0.02);
    return { record: null, ok: false };
  }
}

/**
 * Load the previous run, compute deltas/trend/new/resolved, then persist this run.
 * Store failures are recorded as degraded ("memory") and never thrown.
 */
export async function recallAndPersist(
  store: MemoryStore,
  input: RecallInput,
  tracker: DegradedTracker,
  preloaded?: { record: MemoryRecord | null; ok: boolean },
): Promise<RecallResult> {
  const loaded = preloaded ?? (await loadPrevious(store, input.key, tracker));
  const previous = loaded.record;
  const readOk = loaded.ok;

  const deltas: Record<string, number> = {};
  if (previous) {
    for (const [k, v] of Object.entries(input.metrics)) {
      const prev = previous.metrics[k];
      if (typeof prev === "number") deltas[k] = round(v - prev);
    }
  }
  const prevItems = new Set(previous?.items ?? []);
  const curItems = new Set(input.items);
  const newItems = input.items.filter((i) => !prevItems.has(i));
  const resolved = [...prevItems].filter((i) => !curItems.has(i));

  const firstSeen: Record<string, string> = {};
  for (const item of input.items) firstSeen[item] = previous?.first_seen[item] ?? input.nowIso;

  const baseline: Record<string, number> = {};
  for (const m of input.baselineMetrics ?? []) {
    const cur = input.metrics[m];
    if (typeof cur !== "number" || !Number.isFinite(cur)) continue;
    const prev = previous?.baseline[m];
    baseline[m] = round(typeof prev === "number" ? prev + EWMA_ALPHA * (cur - prev) : cur);
  }

  let trend: MemoryBlock["trend"] = readOk ? "first_run" : "unknown";
  if (previous) {
    const cur = input.metrics[input.primaryMetric] ?? 0;
    const prev = previous.metrics[input.primaryMetric] ?? 0;
    const band = (input.stableBand ?? 0.02) * Math.max(Math.abs(prev), 1);
    if (Math.abs(cur - prev) <= band) trend = "stable";
    else trend = cur > prev === input.higherIsWorse ? "worsening" : "improving";
  }

  const record: MemoryRecord = {
    v: 1,
    tool: input.tool,
    key: input.key,
    run_at: input.nowIso,
    runs_seen: (previous?.runs_seen ?? 0) + 1,
    metrics: input.metrics,
    baseline,
    items: input.items.slice(0, 2_000),
    first_seen: firstSeen,
  };
  let persisted = true;
  try {
    await store.put(input.key, record);
  } catch (err) {
    persisted = false;
    tracker.skip("memory", "store_error", `memory write failed: ${String((err as Error)?.message ?? err)}`, "next run cannot compute deltas", 0);
  }

  return {
    previous,
    firstSeen,
    block: {
      key: input.key,
      store: store.kind,
      previous_run_at: previous?.run_at ?? null,
      runs_seen: record.runs_seen,
      trend,
      deltas,
      baseline: previous ? previous.baseline : null,
      new_items: newItems.slice(0, 50),
      resolved_items: resolved.slice(0, 50),
      persisted,
    },
  };
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}
