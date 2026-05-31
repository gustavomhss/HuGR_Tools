// HS256 (HMAC-SHA256) JWT verification for the inline-auth fallback.
//
// When a worker has no an /introspect endpoint yet, it can still authenticate
// UNFORGEABLE tokens locally: clients present a standard HS256 JWT signed with a
// shared secret, and the worker verifies the signature with Web Crypto (available on
// both CF Workers and Node 18+). This replaces the old base64-only "inline JWT" that
// accepted any payload with no signature.
//
// Token format: `base64url(header).base64url(payload).base64url(signature)`
//   header  = {"alg":"HS256","typ":"JWT"}
//   payload = {"sub": "...", "plan": "pro", "scopes": ["..."], "exp": <unix-seconds>}
//   signature = HMAC-SHA256(secret, `${header}.${payload}`)

import type { Plan } from "../ports/identity.js";

export interface HmacClaims {
  id: string;
  plan: Plan;
  scopes: string[];
  /** Expiry in epoch MILLISECONDS (JWT `exp` is seconds; converted here). Null if absent. */
  expiresAt: number | null;
  /** The full decoded payload, for downstream consumers. */
  raw: Record<string, unknown>;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Sign a payload as an HS256 JWT with `secret`. Helper for issuing tokens (tests,
 * token-minting scripts). The worker side only ever calls {@link verifyHs256}.
 */
export async function signHs256(
  payload: Record<string, unknown>,
  secret: string,
): Promise<string> {
  const enc = new TextEncoder();
  const header = bytesToBase64Url(enc.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const body = bytesToBase64Url(enc.encode(JSON.stringify(payload)));
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(`${header}.${body}`));
  return `${header}.${body}.${bytesToBase64Url(new Uint8Array(sig))}`;
}

function base64UrlToBytes(input: string): Uint8Array {
  const b64 = input.replace(/-/g, "+").replace(/_/g, "/");
  const padded = b64.padEnd(Math.ceil(b64.length / 4) * 4, "=");
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function decodeJson(segment: string): Record<string, unknown> | null {
  try {
    return JSON.parse(new TextDecoder().decode(base64UrlToBytes(segment))) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function parsePlan(value: unknown): Plan {
  if (value === "free" || value === "pro" || value === "team" || value === "enterprise") return value;
  return "free";
}

function parseScopes(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value === "string" && value.length > 0) return value.split(",").map((s) => s.trim());
  return [];
}

/**
 * Verify an HS256 JWT against `secret`. Returns the claims on a valid signature, or
 * `null` when the token is malformed, uses a non-HS256 alg, has a bad signature, or
 * carries no subject. Expiry is NOT enforced here — the caller checks `expiresAt` so
 * it can map an expired token to the right error.
 *
 * Signature verification uses `crypto.subtle.verify`, which compares in constant time.
 */
export async function verifyHs256(token: string, secret: string): Promise<HmacClaims | null> {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [headerSeg, payloadSeg, signatureSeg] = parts;
  if (headerSeg === undefined || payloadSeg === undefined || signatureSeg === undefined) {
    return null;
  }

  const header = decodeJson(headerSeg);
  if (header === null || header["alg"] !== "HS256") return null;

  let signature: Uint8Array;
  try {
    signature = base64UrlToBytes(signatureSeg);
  } catch {
    return null;
  }

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const signedData = new TextEncoder().encode(`${headerSeg}.${payloadSeg}`);
  const valid = await crypto.subtle.verify("HMAC", key, signature, signedData);
  if (!valid) return null;

  const payload = decodeJson(payloadSeg);
  if (payload === null) return null;

  const id = String(payload["sub"] ?? payload["id"] ?? payload["client_id"] ?? "");
  if (!id) return null;

  const exp = payload["exp"];
  const expiresAt = typeof exp === "number" ? exp * 1000 : null;

  return {
    id,
    plan: parsePlan(payload["plan"] ?? payload["tier"]),
    scopes: parseScopes(payload["scopes"]),
    expiresAt,
    raw: payload,
  };
}
