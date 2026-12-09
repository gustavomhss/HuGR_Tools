// Fingerprint memory: recognize recurring incident shapes across runs.

export interface MemoryRecord {
  fingerprint: string;
  occurrences: number;
  first_seen: number;
  last_seen: number;
  last_summary: string;
}

export interface MemoryStore {
  get(key: string): Promise<MemoryRecord | null>;
  put(key: string, record: MemoryRecord): Promise<void>;
}

/** Process-local store (tests / stdio). Swap for KV / Durable Object in production. */
export class InMemoryMemoryStore implements MemoryStore {
  private readonly map = new Map<string, MemoryRecord>();
  async get(key: string): Promise<MemoryRecord | null> {
    return this.map.get(key) ?? null;
  }
  async put(key: string, record: MemoryRecord): Promise<void> {
    this.map.set(key, record);
  }
}

export interface Recurrence {
  fingerprint: string;
  seen_before: boolean;
  /** Occurrences including this run (0 if memory is unavailable). */
  occurrences: number;
  first_seen: string | null;
  last_seen: string | null;
  previous_summary: string | null;
  persisted: boolean;
}

/** Look up the fingerprint, then record this occurrence. Never throws. */
export async function recallAndRemember(
  store: MemoryStore | undefined,
  tool: string,
  fingerprint: string,
  summary: string,
  nowMs: number,
): Promise<Recurrence> {
  const empty: Recurrence = {
    fingerprint,
    seen_before: false,
    occurrences: 0,
    first_seen: null,
    last_seen: null,
    previous_summary: null,
    persisted: false,
  };
  if (!store) return empty;
  const key = `${tool}/${fingerprint}`;
  try {
    const prev = await store.get(key);
    const now = Math.floor(nowMs / 1000);
    const rec: MemoryRecord = {
      fingerprint,
      occurrences: (prev?.occurrences ?? 0) + 1,
      first_seen: prev?.first_seen ?? now,
      last_seen: now,
      last_summary: summary.slice(0, 500),
    };
    await store.put(key, rec);
    return {
      fingerprint,
      seen_before: prev !== null,
      occurrences: rec.occurrences,
      first_seen: new Date(rec.first_seen * 1000).toISOString(),
      last_seen: prev ? new Date(prev.last_seen * 1000).toISOString() : null,
      previous_summary: prev?.last_summary ?? null,
      persisted: true,
    };
  } catch {
    return empty;
  }
}
