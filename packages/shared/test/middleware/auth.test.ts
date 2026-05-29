import { describe, it, expect } from "vitest";
import { authenticate } from "../../src/middleware/auth.js";
import { ToolExecutionError } from "../../src/formatter/errors.js";

const VALID_API_KEY = "a".repeat(32);
const VALID_APP_KEY = "b".repeat(40);

function makeToken(payload: Record<string, unknown>): string {
  return btoa(JSON.stringify(payload));
}

function makeRequest(opts: {
  authHeader?: string;
  apiKey?: string;
  appKey?: string;
  site?: string;
}): Request {
  const headers: Record<string, string> = {};
  if (opts.authHeader !== undefined) headers["Authorization"] = opts.authHeader;
  if (opts.apiKey !== undefined) headers["DD-API-KEY"] = opts.apiKey;
  if (opts.appKey !== undefined) headers["DD-APP-KEY"] = opts.appKey;
  if (opts.site !== undefined) headers["DD-SITE"] = opts.site;
  return new Request("https://example.com", { headers });
}

const VALID_TOKEN = makeToken({ sub: "user-123", email: "test@example.com", tier: "pro" });

describe("authenticate — missing/invalid authorization header", () => {
  it("throws auth_missing when Authorization header is absent", () => {
    const req = makeRequest({ apiKey: VALID_API_KEY, appKey: VALID_APP_KEY });
    expect(() => authenticate(req)).toThrow(ToolExecutionError);
    try {
      authenticate(req);
    } catch (e) {
      expect((e as ToolExecutionError).code).toBe("auth_missing");
    }
  });

  it("throws auth_missing when Authorization header does not start with Bearer", () => {
    const req = makeRequest({
      authHeader: "Basic dXNlcjpwYXNz",
      apiKey: VALID_API_KEY,
      appKey: VALID_APP_KEY,
    });
    expect(() => authenticate(req)).toThrow(ToolExecutionError);
    try {
      authenticate(req);
    } catch (e) {
      expect((e as ToolExecutionError).code).toBe("auth_missing");
    }
  });
});

describe("authenticate — invalid Datadog key formats", () => {
  it("throws invalid_api_key when DD-API-KEY is too short", () => {
    const req = makeRequest({
      authHeader: `Bearer ${VALID_TOKEN}`,
      apiKey: "short",
      appKey: VALID_APP_KEY,
    });
    try {
      authenticate(req);
      expect.fail("should have thrown");
    } catch (e) {
      expect((e as ToolExecutionError).code).toBe("invalid_api_key");
    }
  });

  it("throws invalid_app_key when DD-APP-KEY is too short", () => {
    const req = makeRequest({
      authHeader: `Bearer ${VALID_TOKEN}`,
      apiKey: VALID_API_KEY,
      appKey: "short",
    });
    try {
      authenticate(req);
      expect.fail("should have thrown");
    } catch (e) {
      expect((e as ToolExecutionError).code).toBe("invalid_app_key");
    }
  });
});

describe("authenticate — happy path", () => {
  it("returns User with correct id, email, and tier", () => {
    const req = makeRequest({
      authHeader: `Bearer ${VALID_TOKEN}`,
      apiKey: VALID_API_KEY,
      appKey: VALID_APP_KEY,
    });
    const user = authenticate(req);
    expect(user.id).toBe("user-123");
    expect(user.email).toBe("test@example.com");
    expect(user.tier).toBe("pro");
  });

  it("returns User with apiKey and appKey from headers", () => {
    const req = makeRequest({
      authHeader: `Bearer ${VALID_TOKEN}`,
      apiKey: VALID_API_KEY,
      appKey: VALID_APP_KEY,
    });
    const user = authenticate(req);
    expect(user.apiKey).toBe(VALID_API_KEY);
    expect(user.appKey).toBe(VALID_APP_KEY);
  });

  it("captures DD-SITE header as ddSite", () => {
    const req = makeRequest({
      authHeader: `Bearer ${VALID_TOKEN}`,
      apiKey: VALID_API_KEY,
      appKey: VALID_APP_KEY,
      site: "datadoghq.eu",
    });
    const user = authenticate(req);
    expect(user.ddSite).toBe("datadoghq.eu");
  });

  it("defaults missing tier to free", () => {
    const tokenNoTier = makeToken({ sub: "user-456", email: "x@y.com" });
    const req = makeRequest({
      authHeader: `Bearer ${tokenNoTier}`,
      apiKey: VALID_API_KEY,
      appKey: VALID_APP_KEY,
    });
    const user = authenticate(req);
    expect(user.tier).toBe("free");
  });
});
