// SS-018: Durable Objects schema — per-user state with SQLite
// State vars from spec P06: serviceTopology, recentChanges,
// cachedSpans, cachedMetrics, apiQuotas, userPreferences

import { CACHE_TTLS } from "../constants.js";
import type { DatadogApiName, CachedData } from "../types/index.js";

export class CacheStore {
  private storage: Map<string, unknown> = new Map();

  async get<T>(key: string): Promise<CachedData<T> | null> {
    const entry = this.storage.get(key) as CachedData<T> | undefined;
    if (!entry) return null;

    const age = (Date.now() - entry.cachedAt) / 1000;
    if (age > entry.ttl) {
      return { ...entry, stale: true };
    }

    return entry;
  }

  async set<T>(key: string, data: T, ttl: number): Promise<void> {
    const entry: CachedData<T> = {
      data,
      cachedAt: Date.now(),
      ttl,
      stale: false,
    };
    this.storage.set(key, entry);
  }

  async setForApi<T>(
    api: DatadogApiName,
    subKey: string,
    data: T,
  ): Promise<void> {
    const ttl = CACHE_TTLS[api];
    await this.set(`${api}:${subKey}`, data, ttl);
  }

  async getForApi<T>(
    api: DatadogApiName,
    subKey: string,
  ): Promise<CachedData<T> | null> {
    return this.get(`${api}:${subKey}`);
  }

  async delete(key: string): Promise<void> {
    this.storage.delete(key);
  }

  async cleanup(): Promise<number> {
    let cleaned = 0;
    const now = Date.now();
    for (const [key, value] of this.storage.entries()) {
      const entry = value as CachedData<unknown>;
      const age = (now - entry.cachedAt) / 1000;
      // Remove entries that are 2x past TTL (stale grace period)
      if (age > entry.ttl * 2) {
        this.storage.delete(key);
        cleaned++;
      }
    }
    return cleaned;
  }

  get size(): number {
    return this.storage.size;
  }
}
