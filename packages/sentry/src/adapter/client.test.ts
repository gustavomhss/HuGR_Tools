// Tests for SentryClient.parseSentryError — specifically the { detail } body parsing.
// These tests verify that Sentry { detail: "..." } error body is surfaced in the error message.

import { describe, it, expect, vi, afterEach } from "vitest";
import { SentryClient } from "./client.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function makeClient(): SentryClient {
  return new SentryClient({ apiToken: "sntryu_test_token_at_least_10_chars" });
}

describe("SentryClient.parseSentryError — { detail } body parsing", () => {
  it("surfaces Sentry { detail } string from a 404 response with not_found code", async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ detail: "Organization not found." }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      }),
    );
    const client = makeClient();
    let caught: unknown;
    try {
      await client.get("/api/0/organizations/bad-slug/");
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeDefined();
    expect((caught as { code: string }).code).toBe("not_found");
    expect((caught as { message: string }).message).toContain("Organization not found.");
  });

  it("surfaces Sentry { detail } string from a 403 response as forbidden", async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ detail: "You do not have permission to perform this action." }), {
        status: 403,
        headers: { "Content-Type": "application/json" },
      }),
    );
    const client = makeClient();
    let caught: unknown;
    try {
      await client.get("/api/0/projects/acme/backend/");
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeDefined();
    expect((caught as { code: string }).code).toBe("forbidden");
    expect((caught as { message: string }).message).toContain("You do not have permission");
  });

  it("falls back to generic message when response body has no detail field", async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ error: "Something went wrong" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      }),
    );
    const client = makeClient();
    let caught: unknown;
    try {
      await client.get("/api/0/issues/123/");
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeDefined();
    expect((caught as { code: string }).code).toBe("provider_error");
    expect((caught as { message: string }).message).toContain("Sentry API error");
  });

  it("does not surface { detail } body on 429 rate-limit (uses rate_limited code)", async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ detail: "Request was throttled." }), {
        status: 429,
        headers: { "Content-Type": "application/json" },
      }),
    );
    const client = makeClient();
    let caught: unknown;
    try {
      await client.get("/api/0/issues/123/");
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeDefined();
    expect((caught as { code: string }).code).toBe("rate_limited");
  });

  it("prefix is 'Sentry: ' when detail is present", async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ detail: "Org not found" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      }),
    );
    const client = makeClient();
    let caught: unknown;
    try {
      await client.get("/api/0/organizations/missing/");
    } catch (e) {
      caught = e;
    }
    expect((caught as { message: string }).message).toMatch(/^Sentry: /);
  });
});
