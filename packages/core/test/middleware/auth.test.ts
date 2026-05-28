import { describe, it, expect, beforeEach } from "vitest";
import { authenticate } from "../../src/middleware/auth.js";
import { ToolExecutionError } from "../../src/formatter/errors.js";

// === Fixtures ===
const VALID_API_KEY = "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6"; // 32 hex chars
const VALID_APP_KEY = "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0"; // 40 hex chars

function makeToken(payload: Record<string, unknown>): string {
  return btoa(JSON.stringify(payload));
}

function makeRequest(opts: {
  authorization?: string | null;
  apiKey?: string;
  appKey?: string;
}): Request {
  const headers = new Headers();
  if (opts.authorization !== null && opts.authorization !== undefined) {
    headers.set("Authorization", opts.authorization);
  }
  if (opts.apiKey !== undefined) {
    headers.set("DD-API-KEY", opts.apiKey);
  }
  if (opts.appKey !== undefined) {
    headers.set("DD-APP-KEY", opts.appKey);
  }
  return new Request("https://example.com/api", { headers });
}

function makeValidRequest(overrides?: {
  tokenPayload?: Record<string, unknown>;
  apiKey?: string;
  appKey?: string;
}): Request {
  const payload = overrides?.tokenPayload ?? {
    sub: "user-123",
    email: "test@example.com",
    tier: "pro",
  };
  return makeRequest({
    authorization: `Bearer ${makeToken(payload)}`,
    apiKey: overrides?.apiKey ?? VALID_API_KEY,
    appKey: overrides?.appKey ?? VALID_APP_KEY,
  });
}

describe("authenticate", () => {
  describe("valid authentication", () => {
    it("returns a User with correct fields for a valid Bearer token", () => {
      const request = makeValidRequest();
      const user = authenticate(request);

      expect(user.id).toBe("user-123");
      expect(user.email).toBe("test@example.com");
      expect(user.tier).toBe("pro");
      expect(user.apiKey).toBe(VALID_API_KEY);
      expect(user.appKey).toBe(VALID_APP_KEY);
    });

    it("uses 'id' field when 'sub' is absent in token payload", () => {
      const request = makeValidRequest({
        tokenPayload: { id: "user-456", email: "alt@example.com", tier: "team" },
      });
      const user = authenticate(request);

      expect(user.id).toBe("user-456");
      expect(user.email).toBe("alt@example.com");
      expect(user.tier).toBe("team");
    });

    it("defaults tier to 'free' when tier is missing in token", () => {
      const request = makeValidRequest({
        tokenPayload: { sub: "user-789", email: "free@example.com" },
      });
      const user = authenticate(request);

      expect(user.tier).toBe("free");
    });

    it("defaults tier to 'free' when tier is invalid", () => {
      const request = makeValidRequest({
        tokenPayload: { sub: "user-789", email: "bad@example.com", tier: "platinum" },
      });
      const user = authenticate(request);

      expect(user.tier).toBe("free");
    });

    it("accepts all valid tiers: free, pro, team, enterprise", () => {
      for (const tier of ["free", "pro", "team", "enterprise"] as const) {
        const request = makeValidRequest({
          tokenPayload: { sub: "user-1", email: "x@test.com", tier },
        });
        const user = authenticate(request);
        expect(user.tier).toBe(tier);
      }
    });

    it("accepts uppercase hex in API and APP keys", () => {
      const request = makeValidRequest({
        apiKey: "A1B2C3D4E5F6A7B8C9D0E1F2A3B4C5D6",
        appKey: "A1B2C3D4E5F6A7B8C9D0E1F2A3B4C5D6E7F8A9B0",
      });
      const user = authenticate(request);

      expect(user.apiKey).toBe("A1B2C3D4E5F6A7B8C9D0E1F2A3B4C5D6");
      expect(user.appKey).toBe("A1B2C3D4E5F6A7B8C9D0E1F2A3B4C5D6E7F8A9B0");
    });

    it("returns DD-API-KEY and DD-APP-KEY from headers", () => {
      const request = makeValidRequest();
      const user = authenticate(request);

      expect(user.apiKey).toBe(VALID_API_KEY);
      expect(user.appKey).toBe(VALID_APP_KEY);
    });
  });

  describe("missing Authorization header", () => {
    it("throws auth_missing when Authorization header is absent", () => {
      const request = makeRequest({
        authorization: null,
        apiKey: VALID_API_KEY,
        appKey: VALID_APP_KEY,
      });

      expect(() => authenticate(request)).toThrow(ToolExecutionError);
      try {
        authenticate(request);
      } catch (e) {
        expect(e).toBeInstanceOf(ToolExecutionError);
        expect((e as ToolExecutionError).code).toBe("auth_missing");
      }
    });

    it("throws auth_missing when Authorization header does not start with Bearer", () => {
      const request = makeRequest({
        authorization: "Basic abc123",
        apiKey: VALID_API_KEY,
        appKey: VALID_APP_KEY,
      });

      expect(() => authenticate(request)).toThrow(ToolExecutionError);
      try {
        authenticate(request);
      } catch (e) {
        expect((e as ToolExecutionError).code).toBe("auth_missing");
      }
    });
  });

  describe("invalid Bearer token", () => {
    it("throws auth_missing when Bearer token value is just whitespace", () => {
      // Headers API trims trailing whitespace, so "Bearer " becomes "Bearer"
      // which fails the startsWith("Bearer ") check → auth_missing
      const request = makeRequest({
        authorization: "Bearer ",
        apiKey: VALID_API_KEY,
        appKey: VALID_APP_KEY,
      });

      expect(() => authenticate(request)).toThrow(ToolExecutionError);
      try {
        authenticate(request);
      } catch (e) {
        expect((e as ToolExecutionError).code).toBe("auth_missing");
      }
    });

    it("throws auth_invalid when Bearer token is not valid base64", () => {
      const request = makeRequest({
        authorization: "Bearer !!!invalid-base64!!!",
        apiKey: VALID_API_KEY,
        appKey: VALID_APP_KEY,
      });

      expect(() => authenticate(request)).toThrow(ToolExecutionError);
      try {
        authenticate(request);
      } catch (e) {
        expect((e as ToolExecutionError).code).toBe("auth_invalid");
      }
    });

    it("throws auth_invalid when token is not valid base64 JSON", () => {
      const request = makeRequest({
        authorization: "Bearer not-base64-json!!!",
        apiKey: VALID_API_KEY,
        appKey: VALID_APP_KEY,
      });

      expect(() => authenticate(request)).toThrow(ToolExecutionError);
      try {
        authenticate(request);
      } catch (e) {
        expect((e as ToolExecutionError).code).toBe("auth_invalid");
      }
    });

    it("throws auth_invalid when token payload has no user ID (no sub or id)", () => {
      const token = makeToken({ email: "no-id@example.com", tier: "pro" });
      const request = makeRequest({
        authorization: `Bearer ${token}`,
        apiKey: VALID_API_KEY,
        appKey: VALID_APP_KEY,
      });

      expect(() => authenticate(request)).toThrow(ToolExecutionError);
      try {
        authenticate(request);
      } catch (e) {
        expect((e as ToolExecutionError).code).toBe("auth_invalid");
      }
    });
  });

  describe("invalid API key format", () => {
    it("throws invalid_api_key when DD-API-KEY is missing", () => {
      const token = makeToken({ sub: "user-1", email: "a@b.com", tier: "pro" });
      const request = makeRequest({
        authorization: `Bearer ${token}`,
        // no apiKey header
        appKey: VALID_APP_KEY,
      });

      expect(() => authenticate(request)).toThrow(ToolExecutionError);
      try {
        authenticate(request);
      } catch (e) {
        expect((e as ToolExecutionError).code).toBe("invalid_api_key");
      }
    });

    it("throws invalid_api_key when DD-API-KEY is too short", () => {
      const request = makeValidRequest({ apiKey: "abcdef1234567890" }); // 16 chars

      expect(() => authenticate(request)).toThrow(ToolExecutionError);
      try {
        authenticate(request);
      } catch (e) {
        expect((e as ToolExecutionError).code).toBe("invalid_api_key");
      }
    });

    it("throws invalid_api_key when DD-API-KEY is too long", () => {
      const request = makeValidRequest({
        apiKey: "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6ff", // 34 chars
      });

      expect(() => authenticate(request)).toThrow(ToolExecutionError);
      try {
        authenticate(request);
      } catch (e) {
        expect((e as ToolExecutionError).code).toBe("invalid_api_key");
      }
    });

    it("throws invalid_api_key when DD-API-KEY contains non-hex characters", () => {
      const request = makeValidRequest({
        apiKey: "g1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6", // 'g' is not hex
      });

      expect(() => authenticate(request)).toThrow(ToolExecutionError);
      try {
        authenticate(request);
      } catch (e) {
        expect((e as ToolExecutionError).code).toBe("invalid_api_key");
      }
    });
  });

  describe("invalid APP key format", () => {
    it("throws invalid_app_key when DD-APP-KEY is missing", () => {
      const token = makeToken({ sub: "user-1", email: "a@b.com", tier: "pro" });
      const request = makeRequest({
        authorization: `Bearer ${token}`,
        apiKey: VALID_API_KEY,
        // no appKey header
      });

      expect(() => authenticate(request)).toThrow(ToolExecutionError);
      try {
        authenticate(request);
      } catch (e) {
        expect((e as ToolExecutionError).code).toBe("invalid_app_key");
      }
    });

    it("throws invalid_app_key when DD-APP-KEY is too short", () => {
      const request = makeValidRequest({ appKey: "abcdef1234567890abcdef1234567890" }); // 32 chars

      expect(() => authenticate(request)).toThrow(ToolExecutionError);
      try {
        authenticate(request);
      } catch (e) {
        expect((e as ToolExecutionError).code).toBe("invalid_app_key");
      }
    });

    it("throws invalid_app_key when DD-APP-KEY is too long", () => {
      const request = makeValidRequest({
        appKey: "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0ff", // 42 chars
      });

      expect(() => authenticate(request)).toThrow(ToolExecutionError);
      try {
        authenticate(request);
      } catch (e) {
        expect((e as ToolExecutionError).code).toBe("invalid_app_key");
      }
    });

    it("throws invalid_app_key when DD-APP-KEY contains non-hex characters", () => {
      const request = makeValidRequest({
        appKey: "z1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0", // 'z' is not hex
      });

      expect(() => authenticate(request)).toThrow(ToolExecutionError);
      try {
        authenticate(request);
      } catch (e) {
        expect((e as ToolExecutionError).code).toBe("invalid_app_key");
      }
    });
  });

  describe("validation order", () => {
    it("checks Authorization header before DD keys", () => {
      // Both auth header and DD keys are invalid/missing
      const request = makeRequest({
        authorization: null,
        // no apiKey, no appKey
      });

      try {
        authenticate(request);
      } catch (e) {
        // Should fail on auth_missing first, not invalid_api_key
        expect((e as ToolExecutionError).code).toBe("auth_missing");
      }
    });

    it("checks DD-API-KEY before DD-APP-KEY", () => {
      const token = makeToken({ sub: "user-1", email: "a@b.com", tier: "pro" });
      const request = makeRequest({
        authorization: `Bearer ${token}`,
        apiKey: "bad-key",
        appKey: "bad-key",
      });

      try {
        authenticate(request);
      } catch (e) {
        // Should fail on invalid_api_key first, not invalid_app_key
        expect((e as ToolExecutionError).code).toBe("invalid_api_key");
      }
    });
  });
});
