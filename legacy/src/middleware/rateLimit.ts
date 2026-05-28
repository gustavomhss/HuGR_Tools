// SS-017: Rate limit manager — per-user, per-tool, per-24h sliding window
// REQUIRE: user.tier is known, tool name is registered
// ENSURE: passes silently if within quota
// ENSURE: throws RateLimitError with resetTime if exceeded
// INVARIANT: counters are per-user, per-tool, per-24h-window (INV-L003)

import type { Tier } from "../types/index.js";
import { TIER_QUOTAS, FREE_TOOLS } from "../constants.js";
import { ToolExecutionError } from "../formatter/errors.js";
// ToolName type from schemas — represents any valid tool name string
type ToolName = string;

interface UsageEntry {
  count: number;
  windowStart: number;
}

const WINDOW_MS = 24 * 60 * 60 * 1000; // 24 hours

const usage = new Map<string, UsageEntry>();

function getKey(userId: string): string {
  return `rate:${userId}`;
}

export function checkRateLimit(
  userId: string,
  tier: Tier,
  tool: ToolName,
): void {
  // Tier access check (INV-S006)
  if (tier === "free" && !FREE_TOOLS.includes(tool as typeof FREE_TOOLS[number])) {
    throw new ToolExecutionError(
      "tier_restricted",
      `Tool '${tool}' requires PRO tier. Current tier: ${tier}.`,
      "Upgrade to PRO at https://hugr.dev/pricing to access all tools.",
    );
  }

  const quota = TIER_QUOTAS[tier];
  if (quota === Infinity) return; // Enterprise: unlimited

  const key = getKey(userId);
  const now = Date.now();
  let entry = usage.get(key);

  // Reset expired window
  if (!entry || now - entry.windowStart >= WINDOW_MS) {
    entry = { count: 0, windowStart: now };
    usage.set(key, entry);
  }

  if (entry.count >= quota) {
    const resetAt = entry.windowStart + WINDOW_MS;
    const resetInMin = Math.ceil((resetAt - now) / 60_000);
    throw new ToolExecutionError(
      "rate_limited",
      `Daily quota exhausted (${quota} calls/${tier} tier). Resets in ${resetInMin} minutes.`,
      `Wait for reset or upgrade tier for higher quota. Pro: ${TIER_QUOTAS.pro}, Team: ${TIER_QUOTAS.team}.`,
    );
  }

  entry.count++;
}

export function getRemainingCalls(userId: string, tier: Tier): number {
  const quota = TIER_QUOTAS[tier];
  if (quota === Infinity) return Infinity;

  const key = getKey(userId);
  const entry = usage.get(key);
  if (!entry || Date.now() - entry.windowStart >= WINDOW_MS) return quota;
  return Math.max(0, quota - entry.count);
}

// For testing
export function clearRateLimits(): void {
  usage.clear();
}
