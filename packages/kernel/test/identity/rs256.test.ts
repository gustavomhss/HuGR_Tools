import { describe, it, expect, beforeAll } from "vitest";
import { signRs256, verifyRs256 } from "../../src/identity/rs256.js";
import { signHs256 } from "../../src/identity/hmac.js";

// ---------------------------------------------------------------------------
// Key fixtures — a real RSA-2048 keypair generated once via Web Crypto, plus a
// SECOND independent keypair to exercise the wrong-key (cross-key) rejection.
// Web Crypto is available in both vitest/Node and CF Workers, so the same code
// path is exercised here as in production.
// ---------------------------------------------------------------------------

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function wrapPem(label: string, der: ArrayBuffer): string {
  const b64 = bytesToBase64(new Uint8Array(der));
  const lines = b64.match(/.{1,64}/g)?.join("\n") ?? b64;
  return `-----BEGIN ${label}-----\n${lines}\n-----END ${label}-----\n`;
}

async function generateKeypairPem(): Promise<{ publicPem: string; privatePem: string }> {
  // generateKey's CF-Workers-types overload returns CryptoKey | CryptoKeyPair; for an RSA
  // keypair it is always a CryptoKeyPair, and exportKey("spki"/"pkcs8") returns ArrayBuffer.
  const pair = (await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([0x01, 0x00, 0x01]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  const spki = (await crypto.subtle.exportKey("spki", pair.publicKey)) as ArrayBuffer;
  const pkcs8 = (await crypto.subtle.exportKey("pkcs8", pair.privateKey)) as ArrayBuffer;
  return {
    publicPem: wrapPem("PUBLIC KEY", spki),
    privatePem: wrapPem("PRIVATE KEY", pkcs8),
  };
}

let publicPem: string;
let privatePem: string;
// A second, unrelated keypair — its private key signs tokens that the first
// public key must reject (wrong-key case).
let otherPublicPem: string;
let otherPrivatePem: string;

beforeAll(async () => {
  ({ publicPem, privatePem } = await generateKeypairPem());
  ({ publicPem: otherPublicPem, privatePem: otherPrivatePem } = await generateKeypairPem());
}, 30_000); // two RSA-2048 keygens; the default 10s hook timeout is flaky on a loaded/shared CI runner.

describe("rs256 — signRs256 / verifyRs256 round-trip", () => {
  it("verifies a token it just signed (valid)", async () => {
    const token = await signRs256({ sub: "user-1", plan: "pro", scopes: ["hugr:tools"] }, privatePem);
    const claims = await verifyRs256(token, publicPem);
    expect(claims).not.toBeNull();
    expect(claims?.id).toBe("user-1");
    expect(claims?.plan).toBe("pro");
    expect(claims?.scopes).toEqual(["hugr:tools"]);
  });

  it("verifies with a pre-imported public CryptoKey", async () => {
    const token = await signRs256({ sub: "user-2", plan: "team" }, privatePem);
    const key = await crypto.subtle.importKey(
      "spki",
      // re-derive DER from the PEM the same way the module does
      Uint8Array.from(atob(publicPem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "")), (c) =>
        c.charCodeAt(0),
      ).buffer,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
    const claims = await verifyRs256(token, key);
    expect(claims?.id).toBe("user-2");
    expect(claims?.plan).toBe("team");
  });

  it("returns null for a token signed by a DIFFERENT private key (wrong key)", async () => {
    const token = await signRs256({ sub: "user-1", plan: "enterprise" }, otherPrivatePem);
    // The first public key must not validate the other keypair's signature.
    expect(await verifyRs256(token, publicPem)).toBeNull();
    // And, sanity: the other public key DOES validate it.
    expect(await verifyRs256(token, otherPublicPem)).not.toBeNull();
  });

  it("returns null when the payload is tampered after signing (forgery)", async () => {
    const token = await signRs256({ sub: "user-1", plan: "free" }, privatePem);
    const [h, , s] = token.split(".");
    // Swap the payload for a forged enterprise one, keep the old signature.
    const forgedPayload = btoa(JSON.stringify({ sub: "user-1", plan: "enterprise" }))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
    expect(await verifyRs256(`${h}.${forgedPayload}.${s}`, publicPem)).toBeNull();
  });

  it("returns null for the OLD base64-only token (no signature)", async () => {
    const legacy = btoa(JSON.stringify({ sub: "x", plan: "enterprise", scopes: ["hugr:tools"] }));
    expect(await verifyRs256(legacy, publicPem)).toBeNull();
  });

  // --- Algorithm-confusion family --------------------------------------------

  it("returns null for a non-RS256 alg header (alg:none downgrade)", async () => {
    const enc = (o: unknown) =>
      btoa(JSON.stringify(o)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const token = `${enc({ alg: "none", typ: "JWT" })}.${enc({ sub: "x", plan: "enterprise" })}.`;
    expect(await verifyRs256(token, publicPem)).toBeNull();
  });

  it("returns null for the RS256→HS256 algorithm-confusion attack", async () => {
    // Classic attack: attacker takes the PUBLIC key (known to all workers), uses it as an
    // HMAC secret to sign a forged token, and flips the header alg to HS256 hoping the
    // verifier treats the public key bytes as an HMAC secret. verifyRs256 hard-requires
    // alg:"RS256", so the HS256-signed token is rejected outright.
    const forged = await signHs256({ sub: "attacker", plan: "enterprise" }, publicPem);
    const header = JSON.parse(atob(forged.split(".")[0]!.replace(/-/g, "+").replace(/_/g, "/")));
    expect(header.alg).toBe("HS256"); // sanity: the token really is an HS256 token
    expect(await verifyRs256(forged, publicPem)).toBeNull();
  });

  // --- Structural / claim validation -----------------------------------------

  it("returns null for malformed tokens", async () => {
    expect(await verifyRs256("not-a-jwt", publicPem)).toBeNull();
    expect(await verifyRs256("a.b", publicPem)).toBeNull();
    expect(await verifyRs256("", publicPem)).toBeNull();
  });

  it("returns null when subject is missing", async () => {
    const token = await signRs256({ plan: "pro" }, privatePem);
    expect(await verifyRs256(token, publicPem)).toBeNull();
  });

  it("returns null (fail-closed) for a malformed public key PEM", async () => {
    const token = await signRs256({ sub: "u", plan: "pro" }, privatePem);
    expect(await verifyRs256(token, "-----BEGIN PUBLIC KEY-----\nnot-base64!!!\n-----END PUBLIC KEY-----")).toBeNull();
  });

  it("converts exp (seconds) to expiresAt (ms)", async () => {
    const exp = 1_900_000_000; // seconds
    const token = await signRs256({ sub: "u", exp }, privatePem);
    const claims = await verifyRs256(token, publicPem);
    expect(claims?.expiresAt).toBe(exp * 1000);
  });

  it("surfaces an already-expired token's expiresAt (caller enforces expiry)", async () => {
    // verifyRs256 itself does not enforce expiry — it returns the past expiresAt so the
    // auth layer can map it to the right error (mirrors verifyHs256).
    const exp = 1_000; // long past, in seconds
    const token = await signRs256({ sub: "u", plan: "pro", exp }, privatePem);
    const claims = await verifyRs256(token, publicPem);
    expect(claims).not.toBeNull();
    expect(claims?.expiresAt).toBe(exp * 1000);
    expect(claims!.expiresAt!).toBeLessThan(Date.now());
  });

  it("defaults plan to free for an unknown plan value", async () => {
    const token = await signRs256({ sub: "u", plan: "wizard" }, privatePem);
    expect((await verifyRs256(token, publicPem))?.plan).toBe("free");
  });

  it("embeds an optional kid in the header for key rotation", async () => {
    const token = await signRs256({ sub: "u", plan: "pro" }, privatePem, "key-2026-q2");
    const header = JSON.parse(atob(token.split(".")[0]!.replace(/-/g, "+").replace(/_/g, "/")));
    expect(header.kid).toBe("key-2026-q2");
    expect(header.alg).toBe("RS256");
    // kid does not affect verification with the matching key.
    expect(await verifyRs256(token, publicPem)).not.toBeNull();
  });
});
