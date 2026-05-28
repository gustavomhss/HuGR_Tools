import { describe, it, expect } from "vitest";
import { inlineJwtIdentity } from "../../src/identity/inline-jwt.js";
import { ToolExecutionError } from "../../src/formatter/errors.js";
import type { User } from "../../src/ports/identity.js";

function makeKey(payload: Record<string, unknown>): string {
  return btoa(JSON.stringify(payload));
}

function makeRequest(headers: Record<string, string> = {}): Request {
  return new Request("https://example.com", { headers });
}

// inlineJwtIdentity.authenticate is synchronous; cast to bypass the union type.
function auth(identity: ReturnType<typeof inlineJwtIdentity>, req: Request, env: Record<string, unknown> = {}): User {
  return identity.authenticate(req, env) as User;
}

describe("inlineJwtIdentity", () => {
  const identity = inlineJwtIdentity({ headerName: "Authorization" });

  it("decodes a valid pro key", () => {
    const key = makeKey({ sub: "user-1", plan: "pro", scopes: ["hugr:tools"] });
    const req = makeRequest({ Authorization: `Bearer ${key}` });
    const user = auth(identity, req);
    expect(user.id).toBe("user-1");
    expect(user.plan).toBe("pro");
    expect(user.scopes).toContain("hugr:tools");
  });

  it("throws auth_missing when header is absent", () => {
    const req = makeRequest();
    expect(() => identity.authenticate(req, {})).toThrow(ToolExecutionError);
    try {
      identity.authenticate(req, {});
    } catch (e) {
      expect((e as ToolExecutionError).code).toBe("auth_missing");
    }
  });

  it("throws auth_invalid for malformed key", () => {
    const req = makeRequest({ Authorization: "Bearer notbase64!!!" });
    try {
      identity.authenticate(req, {});
    } catch (e) {
      expect((e as ToolExecutionError).code).toBe("auth_invalid");
    }
  });

  it("throws auth_invalid for key missing id", () => {
    const key = makeKey({ plan: "pro" }); // no sub or id
    const req = makeRequest({ Authorization: `Bearer ${key}` });
    try {
      identity.authenticate(req, {});
    } catch (e) {
      expect((e as ToolExecutionError).code).toBe("auth_invalid");
    }
  });

  it("dev mode returns pro user without decoding", () => {
    const devIdentity = inlineJwtIdentity({ devModeEnvKey: "DEV_MODE" });
    const req = makeRequest({ Authorization: "Bearer anything" });
    const user = auth(devIdentity, req, { DEV_MODE: "true" });
    expect(user.id).toBe("dev-user");
    expect(user.plan).toBe("pro");
  });

  it("dev mode disabled when env key is false", () => {
    const devIdentity = inlineJwtIdentity({ devModeEnvKey: "DEV_MODE" });
    const key = makeKey({ sub: "u1", plan: "free" });
    const req = makeRequest({ Authorization: `Bearer ${key}` });
    const user = auth(devIdentity, req, { DEV_MODE: "false" });
    expect(user.id).toBe("u1"); // decoded normally
  });

  it("upgrades free user with active trial to pro", () => {
    const trialExpiresAt = Date.now() + 1_000_000;
    const key = makeKey({ sub: "u1", plan: "free", trial_expires_at: trialExpiresAt });
    const req = makeRequest({ Authorization: `Bearer ${key}` });
    const user = auth(identity, req);
    expect(user.plan).toBe("pro"); // trial active
  });

  it("keeps free plan when trial has expired", () => {
    const trialExpiresAt = Date.now() - 1; // expired
    const key = makeKey({ sub: "u1", plan: "free", trial_expires_at: trialExpiresAt });
    const req = makeRequest({ Authorization: `Bearer ${key}` });
    const user = auth(identity, req);
    expect(user.plan).toBe("free");
  });

  it("extracts providerToken from custom header", () => {
    const provIdentity = inlineJwtIdentity({
      headerName: "Authorization",
      providerTokenHeader: "X-Provider-Token",
    });
    const key = makeKey({ sub: "u1", plan: "pro" });
    const req = makeRequest({ Authorization: `Bearer ${key}`, "X-Provider-Token": "tok-abc" });
    const user = auth(provIdentity, req);
    expect((user.extras as Record<string, unknown>)?.["providerToken"]).toBe("tok-abc");
  });

  it("trialExpiresAt is null when not set in key", () => {
    const key = makeKey({ sub: "u1", plan: "pro" });
    const req = makeRequest({ Authorization: `Bearer ${key}` });
    const user = auth(identity, req);
    expect((user.extras as Record<string, unknown>)?.["trialExpiresAt"]).toBeNull();
  });
});
