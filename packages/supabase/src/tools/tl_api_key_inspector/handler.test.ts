import { describe, it, expect, vi, afterEach } from "vitest";
import { apiKeyInspectorHandler } from "./handler.js";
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

/** Keys deliberately out of alphabetical order to test sorting. */
const threeKeys = [
  {
    name: "service_role key",
    api_key: "sbp_secret_sr_value",
    id: "key-002",
    type: "service_role",
    hash: "def456hash",
    prefix: "sr_prefix_abc",
    description: "Elevated service key",
  },
  {
    name: "anon key",
    api_key: "sbp_secret_anon_value",
    id: "key-001",
    type: "anon",
    hash: "abc123hash",
    prefix: "anon_prefix_xyz",
    description: "Default anon key",
  },
  {
    name: "custom key",
    api_key: "sbp_secret_custom_value",
    id: "key-003",
    type: "custom",
    hash: "ghi789hash",
    prefix: "custom_prefix_lmn",
    description: undefined, // missing description — tests fallback
  },
];

// ─── Tests ──────────────────────────────────────────────────────────

describe("apiKeyInspectorHandler", () => {
  // ── All keys, no filter ──────────────────────────────────────────

  it("returns all API keys with correct context line containing project_ref", async () => {
    globalThis.fetch = mockApiResponse(threeKeys);

    const result = await apiKeyInspectorHandler(
      { project_ref: "proj-ref-123" },
      makeCtx(),
    );

    // LINE 18/62: context line contains project_ref
    expect(result.content).toContain("proj-ref-123");
    // LINE 76: context line starts with "Showing N API key(s)"
    expect(result.content).toContain("Showing 3 API key(s)");
    expect(result.content).toContain("Showing 3 API key(s) for project proj-ref-123");
  });

  it("output contains all CSV headers: Name, Type, Prefix, Description", async () => {
    globalThis.fetch = mockApiResponse(threeKeys);

    const result = await apiKeyInspectorHandler(
      { project_ref: "proj-ref-123" },
      makeCtx(),
    );

    // LINE 48-49: CSV headers
    expect(result.content).toContain("Name");
    expect(result.content).toContain("Type");
    expect(result.content).toContain("Prefix");
    expect(result.content).toContain("Description");
  });

  it("keys are sorted alphabetically by name (a < c < s)", async () => {
    globalThis.fetch = mockApiResponse(threeKeys);

    const result = await apiKeyInspectorHandler(
      { project_ref: "proj-ref-123" },
      makeCtx(),
    );

    // LINE 51: sort removed mutant — verify alphabetical order
    const anonIdx = result.content.indexOf("anon key");
    const customIdx = result.content.indexOf("custom key");
    const srIdx = result.content.indexOf("service_role key");

    expect(anonIdx).toBeGreaterThan(-1);
    expect(customIdx).toBeGreaterThan(-1);
    expect(srIdx).toBeGreaterThan(-1);
    expect(anonIdx).toBeLessThan(customIdx);
    expect(customIdx).toBeLessThan(srIdx);
  });

  it("when description is present, its value appears in the CSV row", async () => {
    globalThis.fetch = mockApiResponse(threeKeys);

    const result = await apiKeyInspectorHandler(
      { project_ref: "proj-ref-123" },
      makeCtx(),
    );

    // LINE 59: k.description ?? "" — when description IS present, show it
    expect(result.content).toContain("Elevated service key");
    expect(result.content).toContain("Default anon key");
  });

  it("when description is missing, row uses empty fallback (no undefined, no replacement text)", async () => {
    // Use a single key with no description to isolate the row
    const keyNoDesc = [
      {
        name: "nodesc key",
        api_key: "sbp_secret_nd",
        id: "key-nd",
        type: "anon",
        hash: "nd_hash",
        prefix: "nd_prefix",
        // description deliberately omitted (undefined)
      },
    ];
    globalThis.fetch = mockApiResponse(keyNoDesc);

    const result = await apiKeyInspectorHandler(
      { project_ref: "proj-ref-123" },
      makeCtx(),
    );

    // LINE 59: k.description ?? "" — when undefined, fallback to ""
    expect(result.content).not.toContain("undefined");
    expect(result.content).not.toContain("Stryker was here");
    expect(result.content).toContain("nodesc key");
    expect(result.content).toContain("nd_prefix");

    // The CSV row for this key should end with an empty description field.
    // Extract lines after the header. CSV format: Name,Type,Prefix,Description
    const lines = result.content.split("\n");
    const dataLines = lines.filter((l) => l.includes("nodesc key"));
    expect(dataLines.length).toBe(1);
    // The line should end with a comma (empty last field) or just have 3 commas
    const commaCount = (dataLines[0].match(/,/g) || []).length;
    expect(commaCount).toBeGreaterThanOrEqual(3); // 4 columns = 3 commas minimum
  });

  it("shows prefix values from each key in output", async () => {
    globalThis.fetch = mockApiResponse(threeKeys);

    const result = await apiKeyInspectorHandler(
      { project_ref: "proj-ref-123" },
      makeCtx(),
    );

    expect(result.content).toContain("sr_prefix_abc");
    expect(result.content).toContain("anon_prefix_xyz");
    expect(result.content).toContain("custom_prefix_lmn");
  });

  it("full api_key values are never exposed in output (INV-S002)", async () => {
    globalThis.fetch = mockApiResponse(threeKeys);

    const result = await apiKeyInspectorHandler(
      { project_ref: "proj-ref-123" },
      makeCtx(),
    );

    expect(result.content).not.toContain("sbp_secret_sr_value");
    expect(result.content).not.toContain("sbp_secret_anon_value");
    expect(result.content).not.toContain("sbp_secret_custom_value");
  });

  // ── service_role hint ────────────────────────────────────────────

  it("when service_role key exists, hint mentions service_role", async () => {
    globalThis.fetch = mockApiResponse(threeKeys);

    const result = await apiKeyInspectorHandler(
      { project_ref: "proj-ref-123" },
      makeCtx(),
    );

    // LINE 79-81: conditional hint for service_role
    const srHint = result.hints.find((h: string) =>
      h.includes("Service role key(s) present"),
    );
    expect(srHint).toBeDefined();
    expect(srHint).toContain("elevated privileges");
    expect(srHint).toContain("client-side code");
  });

  it("when NO service_role key exists, service_role warning hint is absent", async () => {
    const anonOnly = [
      {
        name: "anon key",
        api_key: "sbp_secret_value",
        id: "key-001",
        type: "anon",
        hash: "abc123hash",
        prefix: "anon_prefix",
        description: "Default anon key",
      },
    ];
    globalThis.fetch = mockApiResponse(anonOnly);

    const result = await apiKeyInspectorHandler(
      { project_ref: "proj-ref-123" },
      makeCtx(),
    );

    // LINE 79: when no service_role, hint must NOT be present
    const srHint = result.hints.find((h: string) =>
      h.includes("Service role key(s) present"),
    );
    expect(srHint).toBeUndefined();
  });

  // ── key_id filter ────────────────────────────────────────────────

  it("when key_id is provided, only matching key appears in output", async () => {
    globalThis.fetch = mockApiResponse(threeKeys);

    const result = await apiKeyInspectorHandler(
      { project_ref: "proj-ref-123", key_id: "key-001" },
      makeCtx(),
    );

    // LINE 37/43: filter logic — only key-001 (anon key) should appear
    expect(result.content).toContain("Showing 1 API key(s)");
    expect(result.content).toContain("anon key");
    expect(result.content).not.toContain("service_role key");
    expect(result.content).not.toContain("custom key");
  });

  it("when key_id is empty string, it behaves as no filter (all keys shown)", async () => {
    globalThis.fetch = mockApiResponse(threeKeys);

    const result = await apiKeyInspectorHandler(
      { project_ref: "proj-ref-123", key_id: "" },
      makeCtx(),
    );

    // LINE 37: key_id === "" → hasKeyId is false → all keys shown
    expect(result.content).toContain("Showing 3 API key(s)");
    expect(result.content).toContain("anon key");
    expect(result.content).toContain("service_role key");
    expect(result.content).toContain("custom key");
  });

  it("when key_id is not provided (undefined), all keys shown", async () => {
    globalThis.fetch = mockApiResponse(threeKeys);

    const result = await apiKeyInspectorHandler(
      { project_ref: "proj-ref-123" },
      makeCtx(),
    );

    expect(result.content).toContain("Showing 3 API key(s)");
  });

  // ── Empty results / noDataError conditions ───────────────────────

  it("when 0 keys exist (no filter), hint says 'No API keys found'", async () => {
    globalThis.fetch = mockApiResponse([]);

    const result = await apiKeyInspectorHandler(
      { project_ref: "empty-proj" },
      makeCtx(),
    );

    // LINE 85: sortedKeys.length === 0 && !hasKeyId
    expect(result.content).toContain("Showing 0 API key(s) for project empty-proj");
    const noKeysHint = result.hints.find((h: string) =>
      h.includes("No API keys found"),
    );
    expect(noKeysHint).toBeDefined();
    expect(noKeysHint).toContain("Verify the project_ref");
  });

  it("when keys exist, 'No API keys found' hint is absent", async () => {
    globalThis.fetch = mockApiResponse(threeKeys);

    const result = await apiKeyInspectorHandler(
      { project_ref: "proj-ref-123" },
      makeCtx(),
    );

    // LINE 85: opposite branch — keys exist, so hint must NOT appear
    const noKeysHint = result.hints.find((h: string) =>
      h.includes("No API keys found"),
    );
    expect(noKeysHint).toBeUndefined();
  });

  it("when key_id matches nothing, hint mentions the specific key_id", async () => {
    globalThis.fetch = mockApiResponse(threeKeys);

    const result = await apiKeyInspectorHandler(
      { project_ref: "proj-ref-123", key_id: "key-999" },
      makeCtx(),
    );

    // LINE 91: hasKeyId && sortedKeys.length === 0
    expect(result.content).toContain("Showing 0 API key(s)");
    const notFoundHint = result.hints.find((h: string) =>
      h.includes("key-999"),
    );
    expect(notFoundHint).toBeDefined();
    expect(notFoundHint).toContain("No API key found with ID");
    expect(notFoundHint).toContain("may have been deleted");
  });

  it("when key_id matches a key, 'No API key found with ID' hint is absent", async () => {
    globalThis.fetch = mockApiResponse(threeKeys);

    const result = await apiKeyInspectorHandler(
      { project_ref: "proj-ref-123", key_id: "key-001" },
      makeCtx(),
    );

    // LINE 91: opposite branch — key exists, so "not found" hint must NOT appear
    const notFoundHint = result.hints.find((h: string) =>
      h.includes("No API key found with ID"),
    );
    expect(notFoundHint).toBeUndefined();
  });

  // ── maxResults / slice enforcement ─────────────────────────────

  it("when more than maxResults (10) keys exist, output is capped", async () => {
    // Generate 12 keys — maxResults for "concise" is 10
    const manyKeys = Array.from({ length: 12 }, (_, i) => ({
      name: `key_${String(i).padStart(3, "0")}`,
      api_key: `sbp_secret_${i}`,
      id: `key-${i}`,
      type: "anon",
      hash: `hash${i}`,
      prefix: `pfx${i}`,
      description: `desc ${i}`,
    }));
    globalThis.fetch = mockApiResponse(manyKeys);

    const result = await apiKeyInspectorHandler(
      { project_ref: "proj-ref-123" },
      makeCtx(),
    );

    // LINE 51: slice(0, maxResults) — with 12 keys, only 10 should appear in rows
    // Context line still says total count
    expect(result.content).toContain("Showing 12 API key(s)");

    // Count data rows: key_000 through key_009 should appear, key_010 and key_011 should not
    // (sorted alphabetically, key_000 < key_001 < ... < key_009 < key_010 < key_011)
    expect(result.content).toContain("key_000");
    expect(result.content).toContain("key_009");
    expect(result.content).not.toContain("key_010");
    expect(result.content).not.toContain("key_011");
  });

  // ── 404 / API error ──────────────────────────────────────────────

  it("raises error when project is not found (404)", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response("Project not found", { status: 404 });
    });

    await expect(
      apiKeyInspectorHandler(
        { project_ref: "nonexistent-ref-xyz" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  // ── Static hints always present ──────────────────────────────────

  it("always includes the standard API key type explanation hint", async () => {
    globalThis.fetch = mockApiResponse(threeKeys);

    const result = await apiKeyInspectorHandler(
      { project_ref: "proj-ref-123" },
      makeCtx(),
    );

    const typeHint = result.hints.find((h: string) =>
      h.includes("anon") && h.includes("service_role") && h.includes("custom"),
    );
    expect(typeHint).toBeDefined();
  });

  it("always includes the prefix explanation hint", async () => {
    globalThis.fetch = mockApiResponse(threeKeys);

    const result = await apiKeyInspectorHandler(
      { project_ref: "proj-ref-123" },
      makeCtx(),
    );

    const prefixHint = result.hints.find((h: string) =>
      h.includes("prefix") && h.includes("first characters"),
    );
    expect(prefixHint).toBeDefined();
  });

  // ── Fetch URL contains project_ref ───────────────────────────────

  it("fetches from the correct API endpoint using the project_ref", async () => {
    const fetchMock = mockApiResponse(threeKeys);
    globalThis.fetch = fetchMock;

    await apiKeyInspectorHandler(
      { project_ref: "my-proj-ref-xyz" },
      makeCtx(),
    );

    // LINE 18: URL template `/v1/projects/${params.project_ref}/api-keys`
    const calledUrl = fetchMock.mock.calls[0][0];
    expect(calledUrl).toContain("/v1/projects/my-proj-ref-xyz/api-keys");
  });
});
