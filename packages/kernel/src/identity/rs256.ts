// RS256 (RSASSA-PKCS1-v1_5 + SHA-256) JWT verification for the asymmetric auth mode.
//
// Why asymmetric: the HS256 mode shares ONE secret across all 37 workers, so compromising
// a single worker's environment lets an attacker forge tokens for ALL of them (blast radius
// = the whole fleet). RS256 splits the key in two: the signer (the host) holds the PRIVATE
// key and is the only party that can mint tokens; every worker holds only the PUBLIC key,
// which can verify but NOT sign. Compromising a worker leaks a public key — useless to a
// forger. See docs/architecture/AUTH_PROD.md for the full threat model and migration path.
//
// Token format is the same JWT shape as hmac.ts:
//   `base64url(header).base64url(payload).base64url(signature)`
//   header  = {"alg":"RS256","typ":"JWT","kid"?:"..."}
//   payload = {"sub": "...", "plan": "pro", "scopes": ["..."], "exp": <unix-seconds>}
//   signature = RSASSA-PKCS1-v1_5-SHA256(privateKey, `${header}.${payload}`)
//
// The public key is supplied as SPKI in PEM ("-----BEGIN PUBLIC KEY-----"). Web Crypto's
// importKey is available on both CF Workers and Node 18+, so verification runs unchanged in
// either runtime — no Node `crypto` module, no third-party JWT library.

import type { Plan } from "../ports/identity.js";
import type { HmacClaims } from "./hmac.js";

/**
 * Verified RS256 claims. Identical shape to {@link HmacClaims} so the two modes are
 * interchangeable downstream — only the verification primitive differs.
 */
export type Rs256Claims = HmacClaims;

/** Platform imported-key type, referenced structurally so downstream package tsconfigs
 *  do not need the named DOM/WebWorker `CryptoKey` lib type in scope. */
export type ImportedCryptoKey = Awaited<ReturnType<typeof crypto.subtle.importKey>>;

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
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
 * Strip the PEM armour from a SPKI public key (or PKCS#8 private key) and decode the
 * base64 body to the raw DER bytes that `crypto.subtle.importKey` expects. Whitespace and
 * the `-----BEGIN/END ...-----` lines are removed; the remaining base64 is standard (not
 * base64url), so it is decoded directly.
 */
function pemToDer(pem: string): Uint8Array {
  const body = pem
    .replace(/-----BEGIN [^-]+-----/, "")
    .replace(/-----END [^-]+-----/, "")
    .replace(/\s+/g, "");
  const bin = atob(body);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const RSASSA_PKCS1_SHA256 = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" } as const;

/**
 * Import a SPKI PEM public key for RS256 verification. Memoise the result if you verify
 * many tokens with the same key — importKey is cheap but not free.
 *
 * @throws when the PEM is not a valid SPKI RSA public key.
 */
export async function importRs256PublicKey(spkiPem: string): Promise<ImportedCryptoKey> {
  return crypto.subtle.importKey(
    "spki",
    pemToDer(spkiPem).buffer as ArrayBuffer,
    RSASSA_PKCS1_SHA256,
    false,
    ["verify"],
  );
}

/**
 * Import a PKCS#8 PEM private key for RS256 signing. Used ONLY by the signer side
 * (token-minting CLI, tests). Workers never import a private key.
 *
 * @throws when the PEM is not a valid PKCS#8 RSA private key.
 */
export async function importRs256PrivateKey(pkcs8Pem: string): Promise<ImportedCryptoKey> {
  return crypto.subtle.importKey(
    "pkcs8",
    pemToDer(pkcs8Pem).buffer as ArrayBuffer,
    RSASSA_PKCS1_SHA256,
    false,
    ["sign"],
  );
}

/**
 * Sign a payload as an RS256 JWT with a PKCS#8 private key (PEM string or pre-imported
 * CryptoKey). Helper for the signer side (token-minting CLI, tests). The worker side only
 * ever calls {@link verifyRs256}.
 *
 * @param payload - the JWT claims (e.g. `{ sub, plan, scopes, exp }`).
 * @param privateKey - PKCS#8 PEM string OR a pre-imported signing CryptoKey.
 * @param kid - optional key id, embedded in the header for key-rotation routing.
 */
export async function signRs256(
  payload: Record<string, unknown>,
  privateKey: string | ImportedCryptoKey,
  kid?: string,
): Promise<string> {
  const enc = new TextEncoder();
  const headerObj: Record<string, unknown> = { alg: "RS256", typ: "JWT" };
  if (kid !== undefined) headerObj["kid"] = kid;
  const header = bytesToBase64Url(enc.encode(JSON.stringify(headerObj)));
  const body = bytesToBase64Url(enc.encode(JSON.stringify(payload)));
  const key = typeof privateKey === "string" ? await importRs256PrivateKey(privateKey) : privateKey;
  const sig = await crypto.subtle.sign(
    RSASSA_PKCS1_SHA256.name,
    key,
    enc.encode(`${header}.${body}`),
  );
  return `${header}.${body}.${bytesToBase64Url(new Uint8Array(sig))}`;
}

/**
 * Verify an RS256 JWT against a SPKI public key (PEM string or pre-imported CryptoKey).
 * Returns the claims on a valid signature, or `null` when the token is malformed, uses a
 * non-RS256 alg, has a bad signature, or carries no subject. Expiry is NOT enforced here —
 * the caller checks `expiresAt` so it can map an expired token to the right error (mirrors
 * {@link verifyHs256}).
 *
 * Security notes:
 *   - The `alg` header MUST be exactly "RS256". This is the defence against the classic
 *     RS256→HS256 "algorithm confusion" attack, where an attacker re-signs the token with
 *     HMAC using the PUBLIC key as the HMAC secret and flips the header to "HS256". Because
 *     we hard-require "RS256" and only ever import the key for RSA verification, such a
 *     token is rejected before any HMAC path is reachable.
 *   - `alg:"none"` is likewise rejected (no match for "RS256").
 *   - Signature verification uses `crypto.subtle.verify`, which compares in constant time.
 *
 * @param token - the compact-JWT string.
 * @param publicKey - SPKI PEM string OR a pre-imported verifying CryptoKey.
 */
export async function verifyRs256(
  token: string,
  publicKey: string | ImportedCryptoKey,
): Promise<Rs256Claims | null> {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [headerSeg, payloadSeg, signatureSeg] = parts;
  if (headerSeg === undefined || payloadSeg === undefined || signatureSeg === undefined) {
    return null;
  }

  const header = decodeJson(headerSeg);
  // Hard-require RS256: rejects alg:none and the RS256→HS256 confusion downgrade.
  if (header === null || header["alg"] !== "RS256") return null;

  let signature: Uint8Array;
  try {
    signature = base64UrlToBytes(signatureSeg);
  } catch {
    return null;
  }

  let key: ImportedCryptoKey;
  try {
    key = typeof publicKey === "string" ? await importRs256PublicKey(publicKey) : publicKey;
  } catch {
    // A malformed/non-RSA public key is a configuration error, not a forgery — but we still
    // fail closed (null) rather than throw, so the auth layer maps it to a clean auth error.
    return null;
  }

  const signedData = new TextEncoder().encode(`${headerSeg}.${payloadSeg}`);
  let valid: boolean;
  try {
    valid = await crypto.subtle.verify(RSASSA_PKCS1_SHA256.name, key, signature, signedData);
  } catch {
    return null;
  }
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
