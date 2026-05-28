// SS-015: Auth middleware — Bearer token, DD key format validation
// REQUIRE: request has Authorization header
// ENSURE: returns User with { id, email, tier, apiKey, appKey }
// INVARIANT: no side effects, pure validation (INV-S002: never stores keys)

import type { User, Tier } from "../types/index.js";
import { ToolExecutionError } from "../formatter/errors.js";

const DD_API_KEY_PATTERN = /^[0-9a-f]{32}$/i;
const DD_APP_KEY_PATTERN = /^[0-9a-f]{40}$/i;

export interface AuthEnv {
  JWT_SECRET?: string;
}

export function authenticate(request: Request, _env?: AuthEnv): User {
  // Extract Bearer token
  const authHeader = request.headers.get("Authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    throw new ToolExecutionError(
      "auth_missing",
      "Missing or invalid Authorization header.",
      "Include 'Authorization: Bearer <token>' header in your request.",
    );
  }

  const token = authHeader.slice(7);
  if (!token) {
    throw new ToolExecutionError(
      "auth_invalid",
      "Bearer token is empty.",
      "Provide a valid Bearer token.",
    );
  }

  // Decode token (JWT decode — signature verification delegated to edge)
  // For v1, token is a base64-encoded JSON payload from Stripe/auth flow
  const user = decodeUserToken(token);

  // Validate Datadog API keys from headers (RF-SEC-002)
  const apiKey = request.headers.get("DD-API-KEY") ?? "";
  const appKey = request.headers.get("DD-APP-KEY") ?? "";

  if (!DD_API_KEY_PATTERN.test(apiKey)) {
    throw new ToolExecutionError(
      "invalid_api_key",
      "Invalid DD-API-KEY format. Expected 32 hex characters.",
      "Check your Datadog API key at https://app.datadoghq.com/organization-settings/api-keys",
    );
  }

  if (!DD_APP_KEY_PATTERN.test(appKey)) {
    throw new ToolExecutionError(
      "invalid_app_key",
      "Invalid DD-APP-KEY format. Expected 40 hex characters.",
      "Check your Datadog Application key at https://app.datadoghq.com/organization-settings/application-keys",
    );
  }

  const ddSite = request.headers.get("DD-SITE") ?? undefined;

  return {
    ...user,
    apiKey,
    appKey,
    ddSite,
  };
}

function decodeUserToken(token: string): Omit<User, "apiKey" | "appKey"> {
  try {
    const payload = JSON.parse(atob(token));
    const id = String(payload.sub ?? payload.id ?? "");
    const email = String(payload.email ?? "");
    const tier = parseTier(payload.tier);

    if (!id) {
      throw new Error("Missing user ID in token");
    }

    return { id, email, tier };
  } catch {
    throw new ToolExecutionError(
      "auth_invalid",
      "Invalid authentication token.",
      "Re-authenticate or check your token configuration.",
    );
  }
}

function parseTier(value: unknown): Tier {
  if (
    value === "free" ||
    value === "pro" ||
    value === "team" ||
    value === "enterprise"
  ) {
    return value;
  }
  return "free"; // Default to free if tier missing/invalid
}
