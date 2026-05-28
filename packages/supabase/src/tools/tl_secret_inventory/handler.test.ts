import { describe, it, expect, vi, afterEach } from "vitest";
import { secretInventoryHandler } from "./handler.js";
import { SupabaseManagementClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function mockApiResponse(data: unknown) {
  return vi.fn(async () => {
    return new Response(JSON.stringify(data), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
}

function makeCtx(): ToolContext<SupabaseProvider> {
  return { provider: { supabase: new SupabaseManagementClient({ apiToken: "sbp_test_token_for_unit_tests_only" }) } };
}

// ─── Mock data ──────────────────────────────────────────────────────

/** Deliberately out of alphabetical order to test sorting. */
const threeSecrets = [
  { name: "SUPABASE_URL" },
  { name: "API_KEY" },
  { name: "DATABASE_URL" },
];

// ─── Tests ──────────────────────────────────────────────────────────

describe("secretInventoryHandler", () => {
  // ── All secrets, no filter ───────────────────────────────────────

  it("returns all secrets with context line containing project ref", async () => {
    globalThis.fetch = mockApiResponse(threeSecrets);

    const result = await secretInventoryHandler(
      { ref: "proj-abc-123" },
      makeCtx(),
    );

    // LINE 12/39: context line template contains ref
    expect(result.content).toContain("proj-abc-123");
    expect(result.content).toContain("Showing 3 secret(s) for project proj-abc-123");
  });

  it("output contains CSV header 'Name'", async () => {
    globalThis.fetch = mockApiResponse(threeSecrets);

    const result = await secretInventoryHandler(
      { ref: "proj-abc-123" },
      makeCtx(),
    );

    // LINE 34-35: CSV headers
    // The first line of the CSV section should be the header
    expect(result.content).toContain("Name");
  });

  it("secrets are sorted alphabetically by name (API_KEY < DATABASE_URL < SUPABASE_URL)", async () => {
    globalThis.fetch = mockApiResponse(threeSecrets);

    const result = await secretInventoryHandler(
      { ref: "proj-abc-123" },
      makeCtx(),
    );

    // LINE 37: sort removed mutant — verify alphabetical order
    const apiIdx = result.content.indexOf("API_KEY");
    const dbIdx = result.content.indexOf("DATABASE_URL");
    const supaIdx = result.content.indexOf("SUPABASE_URL");

    expect(apiIdx).toBeGreaterThan(-1);
    expect(dbIdx).toBeGreaterThan(-1);
    expect(supaIdx).toBeGreaterThan(-1);
    expect(apiIdx).toBeLessThan(dbIdx);
    expect(dbIdx).toBeLessThan(supaIdx);
  });

  // ── secret_name filter ───────────────────────────────────────────

  it("when secret_name is provided, only matching secret appears", async () => {
    globalThis.fetch = mockApiResponse(threeSecrets);

    const result = await secretInventoryHandler(
      { ref: "proj-abc-123", secret_name: "API_KEY" },
      makeCtx(),
    );

    // LINE 31: filter ArrowFunction — only API_KEY should appear
    expect(result.content).toContain("Showing 1 secret(s)");
    expect(result.content).toContain("API_KEY");
    expect(result.content).not.toContain("SUPABASE_URL");
    expect(result.content).not.toContain("DATABASE_URL");
  });

  it("when secret_name is NOT provided, all secrets appear", async () => {
    globalThis.fetch = mockApiResponse(threeSecrets);

    const result = await secretInventoryHandler(
      { ref: "proj-abc-123" },
      makeCtx(),
    );

    // LINE 31: opposite branch — no filter → all 3 secrets
    expect(result.content).toContain("Showing 3 secret(s)");
    expect(result.content).toContain("API_KEY");
    expect(result.content).toContain("DATABASE_URL");
    expect(result.content).toContain("SUPABASE_URL");
  });

  // ── Empty results with no filter ─────────────────────────────────

  it("when 0 secrets and no filter, hint says 'No secrets found' with ref", async () => {
    globalThis.fetch = mockApiResponse([]);

    const result = await secretInventoryHandler(
      { ref: "empty-proj" },
      makeCtx(),
    );

    // LINE 59: total === 0 && !params.secret_name
    expect(result.content).toContain("Showing 0 secret(s) for project empty-proj");
    const noSecretsHint = result.hints.find((h: string) =>
      h.includes("No secrets found"),
    );
    expect(noSecretsHint).toBeDefined();
    expect(noSecretsHint).toContain("empty-proj");
  });

  it("when secrets exist, 'No secrets found' hint is absent", async () => {
    globalThis.fetch = mockApiResponse(threeSecrets);

    const result = await secretInventoryHandler(
      { ref: "proj-abc-123" },
      makeCtx(),
    );

    // LINE 59: opposite branch — secrets exist, hint must NOT appear
    const noSecretsHint = result.hints.find((h: string) =>
      h.includes("No secrets found"),
    );
    expect(noSecretsHint).toBeUndefined();
  });

  // ── Empty results with filter ────────────────────────────────────

  it("when secret_name filter matches nothing, hint mentions the filter name and case-sensitivity", async () => {
    globalThis.fetch = mockApiResponse(threeSecrets);

    const result = await secretInventoryHandler(
      { ref: "proj-abc-123", secret_name: "NONEXISTENT_SECRET" },
      makeCtx(),
    );

    // LINE 64: params.secret_name && total === 0
    expect(result.content).toContain("Showing 0 secret(s)");
    const notFoundHint = result.hints.find((h: string) =>
      h.includes("NONEXISTENT_SECRET"),
    );
    expect(notFoundHint).toBeDefined();
    expect(notFoundHint).toContain("case-sensitive");
    expect(notFoundHint).toContain("not found");
  });

  it("when secret_name filter matches, 'not found' filter hint is absent", async () => {
    globalThis.fetch = mockApiResponse(threeSecrets);

    const result = await secretInventoryHandler(
      { ref: "proj-abc-123", secret_name: "API_KEY" },
      makeCtx(),
    );

    // LINE 64: opposite branch — filter matches, no "not found" hint
    const notFoundHint = result.hints.find((h: string) =>
      h.includes("not found in project"),
    );
    expect(notFoundHint).toBeUndefined();
  });

  // ── Threshold hint (>50 secrets) ─────────────────────────────────

  it("when more than 50 secrets, threshold hint appears with '50' in text", async () => {
    // Generate 51 secrets
    const manySecrets = Array.from({ length: 51 }, (_, i) => ({
      name: `SECRET_${String(i).padStart(3, "0")}`,
    }));
    globalThis.fetch = mockApiResponse(manySecrets);

    const result = await secretInventoryHandler(
      { ref: "big-proj" },
      makeCtx(),
    );

    // LINE 69/71: total > 50 threshold hint
    expect(result.content).toContain("Showing 51 secret(s)");
    const thresholdHint = result.hints.find((h: string) =>
      h.includes("51 secrets found"),
    );
    expect(thresholdHint).toBeDefined();
    expect(thresholdHint).toContain("auditing");
    expect(thresholdHint).toContain("stale");
  });

  it("when exactly 50 secrets, threshold hint is absent", async () => {
    const fiftySecrets = Array.from({ length: 50 }, (_, i) => ({
      name: `SECRET_${String(i).padStart(3, "0")}`,
    }));
    globalThis.fetch = mockApiResponse(fiftySecrets);

    const result = await secretInventoryHandler(
      { ref: "mid-proj" },
      makeCtx(),
    );

    // LINE 69: total > 50 — with exactly 50 it should NOT trigger
    const thresholdHint = result.hints.find((h: string) =>
      h.includes("secrets found") && h.includes("auditing"),
    );
    expect(thresholdHint).toBeUndefined();
  });

  it("when 10 secrets, threshold hint is absent", async () => {
    const tenSecrets = Array.from({ length: 10 }, (_, i) => ({
      name: `SECRET_${String(i).padStart(2, "0")}`,
    }));
    globalThis.fetch = mockApiResponse(tenSecrets);

    const result = await secretInventoryHandler(
      { ref: "small-proj" },
      makeCtx(),
    );

    // LINE 69: 10 < 50 → no threshold hint
    const thresholdHint = result.hints.find((h: string) =>
      h.includes("secrets found") && h.includes("auditing"),
    );
    expect(thresholdHint).toBeUndefined();
  });

  // ── Static hints always present ──────────────────────────────────

  it("always includes hint about secret values not being returned", async () => {
    globalThis.fetch = mockApiResponse(threeSecrets);

    const result = await secretInventoryHandler(
      { ref: "proj-abc-123" },
      makeCtx(),
    );

    // LINE 53-56: static hints array
    const valuesHint = result.hints.find((h: string) =>
      h.includes("Secret values are not returned"),
    );
    expect(valuesHint).toBeDefined();
  });

  it("always includes hint about Edge Functions injection", async () => {
    globalThis.fetch = mockApiResponse(threeSecrets);

    const result = await secretInventoryHandler(
      { ref: "proj-abc-123" },
      makeCtx(),
    );

    const edgeHint = result.hints.find((h: string) =>
      h.includes("Edge Functions"),
    );
    expect(edgeHint).toBeDefined();
  });

  it("always includes hint about bulk management (POST/DELETE)", async () => {
    globalThis.fetch = mockApiResponse(threeSecrets);

    const result = await secretInventoryHandler(
      { ref: "proj-abc-123" },
      makeCtx(),
    );

    const bulkHint = result.hints.find((h: string) =>
      h.includes("bulk arrays") && h.includes("POST"),
    );
    expect(bulkHint).toBeDefined();
  });

  // ── maxResults / slice enforcement ─────────────────────────────

  it("when more than maxResults (10) secrets exist, output rows are capped at 10", async () => {
    // Generate 12 secrets — maxResults for "concise" is 10
    const twelveSecrets = Array.from({ length: 12 }, (_, i) => ({
      name: `SECRET_${String(i).padStart(3, "0")}`,
    }));
    globalThis.fetch = mockApiResponse(twelveSecrets);

    const result = await secretInventoryHandler(
      { ref: "proj-abc-123" },
      makeCtx(),
    );

    // LINE 37: slice(0, maxResults) — total shows 12, but only first 10 sorted rows appear
    expect(result.content).toContain("Showing 12 secret(s)");
    // Sorted: SECRET_000 through SECRET_011. First 10 = SECRET_000..SECRET_009
    expect(result.content).toContain("SECRET_000");
    expect(result.content).toContain("SECRET_009");
    expect(result.content).not.toContain("SECRET_010");
    expect(result.content).not.toContain("SECRET_011");
  });

  // ── 404 / API error ──────────────────────────────────────────────

  it("raises error when project ref is not found (404)", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response("Project not found", { status: 404 });
    });

    await expect(
      secretInventoryHandler({ ref: "nonexistent" }, makeCtx()),
    ).rejects.toThrow();
  });

  // ── Fetch URL contains ref ───────────────────────────────────────

  it("fetches from the correct API endpoint using the ref", async () => {
    const fetchMock = mockApiResponse(threeSecrets);
    globalThis.fetch = fetchMock;

    await secretInventoryHandler(
      { ref: "my-ref-xyz" },
      makeCtx(),
    );

    // LINE 12: URL template `/v1/projects/${params.ref}/secrets`
    const calledUrl = fetchMock.mock.calls[0][0];
    expect(calledUrl).toContain("/v1/projects/my-ref-xyz/secrets");
  });
});
