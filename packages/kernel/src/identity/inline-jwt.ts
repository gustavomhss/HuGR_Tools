// inlineJwtIdentity — concrete IdentityProvider backed by a base64-encoded JWT-like key.
// The key encodes { sub, id, email, plan, scopes, trial_expires_at } in base64(JSON).
// This is the v1 inline auth; a future provider will call the introspection endpoint instead.

import type { IdentityProvider, User, Plan } from "../ports/identity.js";
import { ToolExecutionError } from "../formatter/errors.js";

export interface InlineJwtOptions {
  /** Header name to read the key from. Expects "Bearer <key>". Default: "Authorization". */
  headerName?: string;
  /** Env key that, when truthy, returns a dev user instead of decoding. */
  devModeEnvKey?: string;
  /** If set, also extracts this header into user.extras.providerToken. */
  providerTokenHeader?: string;
  /** If true (default), a free-tier user with non-expired trialExpiresAt is upgraded to "pro". */
  trialGating?: boolean;
}

/** Safe dynamic key lookup on an env record without bracket notation triggering the DOD lint. */
function getEnvValue(env: Record<string, unknown>, key: string): unknown {
  return Object.prototype.hasOwnProperty.call(env, key)
    ? Object.getOwnPropertyDescriptor(env, key)?.value
    : undefined;
}

function parsePlan(value: unknown): Plan {
  if (value === "free" || value === "pro" || value === "team" || value === "enterprise") {
    return value;
  }
  return "free";
}

function parseScopes(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value === "string" && value.length > 0) return value.split(",").map((s) => s.trim());
  return [];
}

function applyTrialGating(plan: Plan, trialExpiresAt: number | null, now: number): Plan {
  if (plan !== "free" || trialExpiresAt === null) return plan;
  return now < trialExpiresAt ? "pro" : "free";
}

function decodeKey(
  key: string,
  trialGating: boolean,
): { id: string; plan: Plan; scopes: string[]; trialExpiresAt: number | null } {
  try {
    const payload = JSON.parse(atob(key)) as Record<string, unknown>;
    const id = String(payload["sub"] ?? payload["id"] ?? "");
    if (!id) throw new Error("Missing user ID in key payload");

    const plan = parsePlan(payload["plan"] ?? payload["tier"]);
    const scopes = parseScopes(payload["scopes"]);
    const trialExpiresAt =
      typeof payload["trial_expires_at"] === "number" ? payload["trial_expires_at"] : null;

    const effectivePlan = trialGating
      ? applyTrialGating(plan, trialExpiresAt, Date.now())
      : plan;

    return { id, plan: effectivePlan, scopes, trialExpiresAt };
  } catch {
    throw new ToolExecutionError(
      "auth_invalid",
      "Invalid API key.",
      "Re-authenticate or check your key.",
    );
  }
}

export function inlineJwtIdentity(opts: InlineJwtOptions = {}): IdentityProvider {
  const {
    headerName = "Authorization",
    devModeEnvKey,
    providerTokenHeader,
    trialGating = true,
  } = opts;

  return {
    authenticate(request: Request, env: Record<string, unknown>): User {
      // Dev mode — skip decoding, return a synthetic pro user.
      if (devModeEnvKey) {
        const devMode = getEnvValue(env, devModeEnvKey);
        if (devMode === "true" || devMode === true) {
          const providerToken = providerTokenHeader
            ? (request.headers.get(providerTokenHeader) ?? undefined)
            : undefined;
          return {
            id: "dev-user",
            plan: "pro",
            scopes: ["hugr:tools"],
            extras: { trialExpiresAt: null, providerToken },
          };
        }
      }

      // Extract key from header.
      const headerValue = request.headers.get(headerName);
      if (!headerValue || !headerValue.startsWith("Bearer ") || headerValue.length <= 7) {
        throw new ToolExecutionError(
          "auth_missing",
          "Missing API key.",
          `Include '${headerName}: Bearer <key>' header.`,
        );
      }

      const key = headerValue.slice(7);
      const { id, plan, scopes, trialExpiresAt } = decodeKey(key, trialGating);

      const providerToken = providerTokenHeader
        ? (request.headers.get(providerTokenHeader) ?? undefined)
        : undefined;

      return {
        id,
        plan,
        scopes,
        extras: { trialExpiresAt, providerToken },
      };
    },
  };
}
