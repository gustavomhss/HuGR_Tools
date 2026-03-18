// Auth middleware — HuGR API key validation + tier extraction
// The user provides TWO tokens:
//   1. HuGR API key (Authorization: Bearer <hugr-key>) — authenticates with our service
//   2. CF-API-TOKEN — their Cloudflare token (accesses their account)

import type { Tier } from "../constants.js";
import { FREE_TRIAL_DAYS } from "../constants.js";
import { ToolExecutionError } from "../formatter/errors.js";

export interface HugrUser {
  id: string;
  email: string;
  tier: Tier;
  trialExpiresAt: number | null; // Unix ms, null if not on trial
  cloudflareToken: string;
}

export function authenticate(request: Request, env: Record<string, unknown>): HugrUser {
  // 1. Extract HuGR API key from Authorization header
  const authHeader = request.headers.get("Authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ") || authHeader.length <= 7) {
    throw new ToolExecutionError(
      "auth_missing",
      "Missing HuGR API key.",
      "Include 'Authorization: Bearer <your-hugr-api-key>' header. Get your key at https://hugr.dev/dashboard",
    );
  }

  const hugrKey = authHeader.slice(7);

  // 2. Decode the HuGR key (JWT-like base64 payload for v1)
  // In production, this would verify against Stripe/auth backend.
  // For v1, the key encodes: { sub, email, tier, trial_expires_at }
  const user = decodeHugrKey(hugrKey, env);

  // 3. Extract Cloudflare token
  const cfToken = request.headers.get("CF-API-TOKEN");
  if (!cfToken || cfToken.length < 10) {
    // Fallback to env
    const envToken = env["CLOUDFLARE_API_TOKEN"];
    if (typeof envToken === "string" && envToken.length >= 10) {
      return { ...user, cloudflareToken: envToken };
    }
    throw new ToolExecutionError(
      "auth_missing",
      "Missing Cloudflare API token.",
      "Include 'CF-API-TOKEN: <your-cloudflare-token>' header.",
    );
  }

  return { ...user, cloudflareToken: cfToken };
}

function decodeHugrKey(key: string, env: Record<string, unknown>): Omit<HugrUser, "cloudflareToken"> {
  // Development mode: if HUGR_DEV_MODE=true, accept any key and return pro tier
  if (env["HUGR_DEV_MODE"] === "true" || env["HUGR_DEV_MODE"] === true) {
    return {
      id: "dev-user",
      email: "dev@hugr.dev",
      tier: "pro",
      trialExpiresAt: null,
    };
  }

  try {
    const payload = JSON.parse(atob(key));
    const id = String(payload.sub ?? payload.id ?? "");
    const email = String(payload.email ?? "");
    const tier = parseTier(payload.tier);
    const trialExpiresAt = typeof payload.trial_expires_at === "number"
      ? payload.trial_expires_at
      : null;

    if (!id) {
      throw new Error("Missing user ID");
    }

    // Check if trial has expired → downgrade to free
    const effectiveTier = getEffectiveTier(tier, trialExpiresAt);

    return { id, email, tier: effectiveTier, trialExpiresAt };
  } catch {
    throw new ToolExecutionError(
      "auth_invalid",
      "Invalid HuGR API key.",
      "Re-authenticate at https://hugr.dev/dashboard or check your key.",
    );
  }
}

function parseTier(value: unknown): Tier {
  if (value === "free" || value === "pro" || value === "team" || value === "enterprise") {
    return value;
  }
  return "free";
}

function getEffectiveTier(tier: Tier, trialExpiresAt: number | null): Tier {
  if (tier !== "free" || trialExpiresAt === null) return tier;

  // User is on free trial — check if still active
  if (Date.now() < trialExpiresAt) {
    return "pro"; // Trial active → pro access
  }
  return "free"; // Trial expired → free
}
