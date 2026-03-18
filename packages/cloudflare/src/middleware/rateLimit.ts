// Rate limiting — per-user, 24h sliding window, tier-based quotas
// Free: 50/day, Pro: 1000/day, Team: 5000/day, Enterprise: unlimited

import type { Tier } from "../constants.js";
import { TIER_QUOTAS, FREE_TOOLS } from "../constants.js";
import { ToolExecutionError } from "../formatter/errors.js";

interface UsageEntry {
  count: number;
  windowStart: number;
}

const WINDOW_MS = 24 * 60 * 60 * 1000; // 24 hours
const usage = new Map<string, UsageEntry>();

export function checkRateLimit(userId: string, tier: Tier, toolName: string): void {
  // 1. Tier access check — free users can only call FREE_TOOLS
  if (tier === "free" && !FREE_TOOLS.includes(toolName as typeof FREE_TOOLS[number])) {
    throw new ToolExecutionError(
      "tier_restricted",
      `Tool '${toolName}' requires Pro tier. Current tier: ${tier}.`,
      "Upgrade at https://hugr.dev/pricing — 14-day free trial available.",
      FREE_TOOLS.slice(0, 5) as unknown as string[], // suggest some free alternatives
    );
  }

  // 2. Quota check
  const quota = TIER_QUOTAS[tier];
  if (quota === Infinity) return;

  const key = `rate:${userId}`;
  const now = Date.now();
  let entry = usage.get(key);

  if (!entry || now - entry.windowStart >= WINDOW_MS) {
    entry = { count: 0, windowStart: now };
    usage.set(key, entry);
  }

  if (entry.count >= quota) {
    const resetAt = entry.windowStart + WINDOW_MS;
    const resetInMin = Math.ceil((resetAt - now) / 60_000);
    throw new ToolExecutionError(
      "rate_limited",
      `Daily quota exhausted (${quota} calls for ${tier} tier). Resets in ${resetInMin} minutes.`,
      tier === "free"
        ? `Upgrade to Pro (${TIER_QUOTAS.pro} calls/day) at https://hugr.dev/pricing`
        : `Contact sales for higher limits.`,
    );
  }

  entry.count++;
}

export function getRemainingCalls(userId: string, tier: Tier): number {
  const quota = TIER_QUOTAS[tier];
  if (quota === Infinity) return Infinity;
  const key = `rate:${userId}`;
  const entry = usage.get(key);
  if (!entry || Date.now() - entry.windowStart >= WINDOW_MS) return quota;
  return Math.max(0, quota - entry.count);
}
