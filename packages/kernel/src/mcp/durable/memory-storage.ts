// In-memory DurableStorage — satisfies the DO storage contract with a plain Map.
//
// Two uses:
//   1. Unit tests: drive the real `RateLimiter` class without the Workers runtime.
//   2. The "in-memory" / mock-DO strategy in rate-limit.ts, where a single shared
//      MemoryDurableStorage instance models "one global Durable Object" so a test
//      can prove the cap holds across two `createServer` isolates that share it.

import type { DurableStorage } from "./types.js";

/** A Map-backed `DurableStorage`. Not persistent; intended for tests/local only. */
export class MemoryDurableStorage implements DurableStorage {
  private readonly map = new Map<string, unknown>();

  async get<T = unknown>(key: string): Promise<T | undefined> {
    return this.map.get(key) as T | undefined;
  }

  async put<T = unknown>(key: string, value: T): Promise<void> {
    this.map.set(key, value);
  }

  async delete(key: string): Promise<boolean> {
    return this.map.delete(key);
  }

  /** Test-only — drop all window state. */
  clear(): void {
    this.map.clear();
  }
}
