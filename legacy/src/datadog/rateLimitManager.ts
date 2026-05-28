// SS-017 (partial): Per-API rate limit tracking
// Tracks usage against Datadog API rate limits.
// Full per-user rate limiting is in middleware/rateLimit.ts

import { RATE_LIMITS } from "../constants.js";
import type { DatadogApiName, QuotaState } from "../types/index.js";

export class RateLimitManager {
  private quotas = new Map<string, QuotaState>();

  private getKey(api: DatadogApiName, userId: string): string {
    return `${userId}:${api}`;
  }

  canCall(api: DatadogApiName, userId: string): boolean {
    const key = this.getKey(api, userId);
    const quota = this.quotas.get(key);
    if (!quota) return true;

    // Reset expired quotas
    if (Date.now() >= quota.resetAt) {
      this.quotas.delete(key);
      return true;
    }

    return quota.used < quota.limit;
  }

  recordCall(api: DatadogApiName, userId: string): void {
    const key = this.getKey(api, userId);
    const limit = RATE_LIMITS[api];
    let quota = this.quotas.get(key);

    if (!quota || Date.now() >= quota.resetAt) {
      quota = {
        used: 0,
        limit,
        resetAt: Date.now() + 3_600_000, // 1 hour window
      };
      this.quotas.set(key, quota);
    }

    quota.used++;
  }

  getResetTime(api: DatadogApiName, userId: string): number | undefined {
    const key = this.getKey(api, userId);
    return this.quotas.get(key)?.resetAt;
  }

  getRemainingCalls(api: DatadogApiName, userId: string): number {
    const key = this.getKey(api, userId);
    const quota = this.quotas.get(key);
    if (!quota || Date.now() >= quota.resetAt) return RATE_LIMITS[api];
    return Math.max(0, quota.limit - quota.used);
  }
}
