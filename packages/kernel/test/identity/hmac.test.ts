import { describe, it, expect } from "vitest";
import { signHs256, verifyHs256 } from "../../src/identity/hmac.js";

const SECRET = "super-secret-shared-key-at-least-32-bytes-long";

describe("hmac — signHs256 / verifyHs256 round-trip", () => {
  it("verifies a token it just signed", async () => {
    const token = await signHs256({ sub: "user-1", plan: "pro", scopes: ["hugr:tools"] }, SECRET);
    const claims = await verifyHs256(token, SECRET);
    expect(claims).not.toBeNull();
    expect(claims?.id).toBe("user-1");
    expect(claims?.plan).toBe("pro");
    expect(claims?.scopes).toEqual(["hugr:tools"]);
  });

  it("returns null for a wrong secret (forgery attempt)", async () => {
    const token = await signHs256({ sub: "user-1", plan: "enterprise" }, SECRET);
    expect(await verifyHs256(token, "the-wrong-secret")).toBeNull();
  });

  it("returns null when the payload is tampered after signing", async () => {
    const token = await signHs256({ sub: "user-1", plan: "free" }, SECRET);
    const [h, , s] = token.split(".");
    // Swap the payload for a forged enterprise one, keep the old signature.
    const forgedPayload = btoa(JSON.stringify({ sub: "user-1", plan: "enterprise" }))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
    expect(await verifyHs256(`${h}.${forgedPayload}.${s}`, SECRET)).toBeNull();
  });

  it("returns null for the OLD base64-only token (no signature)", async () => {
    // The pre-migration forgeable token: base64(JSON), no signature.
    const legacy = btoa(JSON.stringify({ sub: "x", plan: "enterprise", scopes: ["hugr:tools"] }));
    expect(await verifyHs256(legacy, SECRET)).toBeNull();
  });

  it("returns null for a non-HS256 alg header (alg:none downgrade)", async () => {
    const enc = (o: unknown) =>
      btoa(JSON.stringify(o)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const token = `${enc({ alg: "none", typ: "JWT" })}.${enc({ sub: "x", plan: "enterprise" })}.`;
    expect(await verifyHs256(token, SECRET)).toBeNull();
  });

  it("returns null for malformed tokens", async () => {
    expect(await verifyHs256("not-a-jwt", SECRET)).toBeNull();
    expect(await verifyHs256("a.b", SECRET)).toBeNull();
    expect(await verifyHs256("", SECRET)).toBeNull();
  });

  it("returns null when subject is missing", async () => {
    const token = await signHs256({ plan: "pro" }, SECRET);
    expect(await verifyHs256(token, SECRET)).toBeNull();
  });

  it("converts exp (seconds) to expiresAt (ms)", async () => {
    const exp = 1_900_000_000; // seconds
    const token = await signHs256({ sub: "u", exp }, SECRET);
    const claims = await verifyHs256(token, SECRET);
    expect(claims?.expiresAt).toBe(exp * 1000);
  });

  it("defaults plan to free for an unknown plan value", async () => {
    const token = await signHs256({ sub: "u", plan: "wizard" }, SECRET);
    expect((await verifyHs256(token, SECRET))?.plan).toBe("free");
  });
});
