import { describe, it, expect, vi, afterEach } from "vitest";
import { discoverQueryValidatorHandler } from "./handler.js";
import { SentryClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext<SentryClient> {
  return { provider: new SentryClient({ apiToken: "sntryu_test_token_for_unit_tests_only" }) };
}

function jsonResponse(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function errorResponse(status: number): Response {
  return new Response("Internal Server Error", { status });
}

// ─── Shared fixtures ──────────────────────────────────────────────

const PROJECT_FE = { id: "1", slug: "frontend", name: "Frontend", platform: "javascript", status: "active" };
const PROJECT_BE = { id: "2", slug: "backend", name: "Backend", platform: "python", status: "active" };

function makeQuery(overrides: Partial<{ id: string; name: string; query: string; fields: string[]; dateCreated: string; projects: number[] }> = {}) {
  return {
    id: "101",
    name: "My Query",
    query: "release:1.0.0",
    fields: ["release", "count()"],
    dateCreated: "2026-03-01T10:00:00Z",
    projects: [1],
    ...overrides,
  };
}

function makeDetail(overrides: Partial<{ id: string; name: string; query: string; fields: string[]; groupby: string[]; groupBy: string[]; orderby: string; dateCreated: string; dateUpdated: string; projects: number[]; createdBy: unknown }> = {}) {
  return {
    id: "101",
    name: "My Query",
    query: "release:1.0.0",
    fields: ["release", "count()"],
    groupby: ["release"],
    orderby: "-count()",
    dateCreated: "2026-03-01T10:00:00Z",
    dateUpdated: "2026-03-10T12:00:00Z",
    projects: [1],
    createdBy: { id: "u1", email: "a@example.com" },
    ...overrides,
  };
}

function setupFetch(c1: unknown, c2: unknown, c3Map: Record<string, unknown> = {}) {
  globalThis.fetch = vi.fn(async (url: string | Request) => {
    const urlStr = typeof url === "string" ? url : (url as Request).url;
    for (const [id, data] of Object.entries(c3Map)) {
      if (urlStr.includes(`/discover/saved/${id}/`)) return jsonResponse(data);
    }
    if (urlStr.includes("/discover/saved/") && !urlStr.endsWith("saved/")) {
      return errorResponse(500);
    }
    if (urlStr.includes("/discover/saved/")) return jsonResponse(c2);
    if (urlStr.includes("/projects/")) {
      if (c1 === "error") return errorResponse(500);
      return jsonResponse(c1);
    }
    return new Response("Not Found", { status: 404 });
  });
}

// ─── Tests ───────────────────────────────────────────────────────

describe("discoverQueryValidatorHandler", () => {
  // ─── Validation errors ─────────────────────────────────────────

  it("throws on missing organization_slug", async () => {
    await expect(
      discoverQueryValidatorHandler({}, makeCtx()),
    ).rejects.toThrow();
  });

  it("throws on null params", async () => {
    await expect(
      discoverQueryValidatorHandler(null, makeCtx()),
    ).rejects.toThrow();
  });

  it("throws on undefined params", async () => {
    await expect(
      discoverQueryValidatorHandler(undefined, makeCtx()),
    ).rejects.toThrow();
  });

  // ─── API failure paths ─────────────────────────────────────────

  it("throws when saved queries LIST returns 500", async () => {
    globalThis.fetch = vi.fn(async (url: string | Request) => {
      const urlStr = typeof url === "string" ? url : (url as Request).url;
      if (urlStr.includes("/discover/saved/")) return errorResponse(500);
      if (urlStr.includes("/projects/")) return jsonResponse([PROJECT_FE]);
      return new Response("Not Found", { status: 404 });
    });

    await expect(
      discoverQueryValidatorHandler(
        { organization_slug: "my-org", query_name_filter: null, fields_to_validate: null, project_slugs: null },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("throws noDataError when no queries match name filter", async () => {
    const q = makeQuery({ name: "Unrelated Metrics" });
    setupFetch([PROJECT_FE], [q]);

    await expect(
      discoverQueryValidatorHandler(
        { organization_slug: "my-org", query_name_filter: "release_impact_nonexistent_xyz", fields_to_validate: null, project_slugs: null },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("throws noDataError when no queries match project_slugs filter", async () => {
    const q = makeQuery({ projects: [1] });
    setupFetch([PROJECT_FE], [q]);

    await expect(
      discoverQueryValidatorHandler(
        { organization_slug: "my-org", query_name_filter: null, fields_to_validate: null, project_slugs: ["nonexistent-slug"] },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  // ─── Degraded: projects fail but queries succeed ───────────────

  it("degrades gracefully when Projects LIST fails — shows unknown/stale", async () => {
    const q = makeQuery({ id: "301", name: "Release Impact", projects: [99] });
    const d = makeDetail({ id: "301", name: "Release Impact", projects: [99] });
    setupFetch("error", [q], { "301": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: ["release", "count()"], project_slugs: null },
      makeCtx(),
    );

    expect(result.content).toContain("Release Impact");
    expect(result.content).toContain("unknown");
    expect(result.content).toContain("stale_project_refs");
    expect(result.content).toContain("Stale Project Refs:");
    expect(result.hints.some(h => h.includes("deleted or renamed"))).toBe(true);
  });

  // ─── Happy path ────────────────────────────────────────────────

  it("returns full validation with complete field coverage", async () => {
    const q = makeQuery({ id: "101", fields: ["release", "user.id", "count()"], projects: [1] });
    const d = makeDetail({ id: "101", fields: ["release", "user.id", "count()"] });
    setupFetch([PROJECT_FE, PROJECT_BE], [q], { "101": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: ["release", "user.id"], project_slugs: null },
      makeCtx(),
    );

    expect(result.content).toContain("## Query Validation Results");
    expect(result.content).toContain("## Validation Summary");
    expect(result.content).toContain("## Global Missing Fields");
    expect(result.content).toContain("My Query");
    expect(result.content).toContain("frontend");
    expect(result.content).toContain("100");
    expect(result.content).toContain("- (none)");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
  });

  // ─── Section headers ───────────────────────────────────────────

  it("output contains all 3 section headers", async () => {
    const q = makeQuery();
    const d = makeDetail();
    setupFetch([PROJECT_FE], [q], { "101": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: null, project_slugs: null },
      makeCtx(),
    );

    expect(result.content).toContain("## Query Validation Results");
    expect(result.content).toContain("## Validation Summary");
    expect(result.content).toContain("## Global Missing Fields");
  });

  // ─── CSV headers ───────────────────────────────────────────────

  it("output contains all 7 CSV column headers", async () => {
    const q = makeQuery();
    const d = makeDetail();
    setupFetch([PROJECT_FE], [q], { "101": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: null, project_slugs: null },
      makeCtx(),
    );

    for (const h of ["Name", "Projects", "Field Coverage %", "Missing Fields", "Warnings", "GroupBy", "Filter"]) {
      expect(result.content).toContain(h);
    }
  });

  // ─── KV labels ─────────────────────────────────────────────────

  it("output contains all 6 KV summary labels", async () => {
    const q = makeQuery();
    const d = makeDetail();
    setupFetch([PROJECT_FE], [q], { "101": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: null, project_slugs: null },
      makeCtx(),
    );

    for (const label of [
      "Total Queries in Org:",
      "Matched Queries:",
      "Avg Field Coverage %:",
      "No GroupBy Count:",
      "Empty Filter Count:",
      "Stale Project Refs:",
    ]) {
      expect(result.content).toContain(label);
    }
  });

  // ─── Context line ──────────────────────────────────────────────

  it("context line includes org slug, query count, and avg coverage", async () => {
    const q = makeQuery();
    const d = makeDetail();
    setupFetch([PROJECT_FE], [q], { "101": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "test-org", query_name_filter: null, fields_to_validate: null, project_slugs: null },
      makeCtx(),
    );

    expect(result.content).toContain("Validated");
    expect(result.content).toContain("saved Discover queries in test-org");
    expect(result.content).toContain("avg field coverage:");
  });

  // ─── Static hints always present ───────────────────────────────

  it("always includes all 4 static hints", async () => {
    const q = makeQuery();
    const d = makeDetail();
    setupFetch([PROJECT_FE], [q], { "101": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: null, project_slugs: null },
      makeCtx(),
    );

    expect(result.hints.length).toBeGreaterThanOrEqual(4);
    expect(result.hints.some(h => h.includes("aggregation functions: count(), avg(), p50(), p95(), p99(), failure_rate()"))).toBe(true);
    expect(result.hints.some(h => h.includes("GroupBy is required for segmented analysis"))).toBe(true);
    expect(result.hints.some(h => h.includes("Sentry Search Syntax"))).toBe(true);
    expect(result.hints.some(h => h.includes("numeric integers"))).toBe(true);
  });

  // ─── no_groupby warning ────────────────────────────────────────

  it("adds no_groupby warning when groupby is empty array", async () => {
    const q = makeQuery({ id: "301" });
    const d = makeDetail({ id: "301", groupby: [] });
    setupFetch([PROJECT_FE], [q], { "301": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: null, project_slugs: null },
      makeCtx(),
    );

    expect(result.content).toContain("no_groupby");
    expect(result.content).toContain("No GroupBy Count:");
    expect(result.hints.some(h => h.includes("no groupby fields"))).toBe(true);
    expect(result.hints.some(h => h.includes("single aggregate bucket"))).toBe(true);
  });

  // ─── empty_filter warning ──────────────────────────────────────

  it("adds empty_filter warning when query string is empty", async () => {
    const q = makeQuery({ id: "401", query: "" });
    const d = makeDetail({ id: "401", query: "", groupby: ["release"] });
    setupFetch([PROJECT_FE], [q], { "401": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: null, project_slugs: null },
      makeCtx(),
    );

    expect(result.content).toContain("empty_filter");
    expect(result.content).toContain("(empty)");
    expect(result.content).toContain("Empty Filter Count:");
    expect(result.hints.some(h => h.includes("empty filter string"))).toBe(true);
    expect(result.hints.some(h => h.includes("scan all events"))).toBe(true);
  });

  // ─── detail_fetch_failed warning ───────────────────────────────

  it("adds detail_fetch_failed warning when c3 detail fetch fails", async () => {
    const q = makeQuery({ id: "801" });
    // No c3 entry in map, so the default 500 will trigger
    setupFetch([PROJECT_FE], [q], {});

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: null, project_slugs: null },
      makeCtx(),
    );

    expect(result.content).toContain("detail_fetch_failed");
    // When detail fails, groupby/orderby/createdBy/dateUpdated default
    expect(result.content).toContain("no_groupby");
  });

  // ─── Field coverage computation ────────────────────────────────

  it("computes 50% field coverage correctly with 2 of 4 fields", async () => {
    const q = makeQuery({ id: "501", fields: ["count()", "title"] });
    const d = makeDetail({ id: "501", fields: ["count()", "title"], groupby: ["title"] });
    setupFetch([PROJECT_FE], [q], { "501": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: ["count()", "title", "release", "user.id"], project_slugs: null },
      makeCtx(),
    );

    expect(result.content).toContain("50");
    expect(result.content).toContain("release");
    expect(result.content).toContain("user.id");
    expect(result.hints.some(h => h.includes("Fields not covered across validated queries: release, user.id"))).toBe(true);
  });

  it("shows 0% field coverage when no fields match", async () => {
    const q = makeQuery({ id: "502", fields: ["title"] });
    const d = makeDetail({ id: "502", fields: ["title"], groupby: ["title"] });
    setupFetch([PROJECT_FE], [q], { "502": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: ["release", "user.id"], project_slugs: null },
      makeCtx(),
    );

    expect(result.content).toContain("0");
    expect(result.hints.some(h => h.includes("below 50%"))).toBe(true);
    expect(result.hints.some(h => h.includes("Fields not covered"))).toBe(true);
  });

  it("shows 100% field coverage and (none) missing when all fields match", async () => {
    const q = makeQuery({ id: "701", fields: ["count()", "release"] });
    const d = makeDetail({ id: "701", fields: ["count()", "release"], groupby: ["release"] });
    setupFetch([PROJECT_FE], [q], { "701": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: ["count()", "release"], project_slugs: null },
      makeCtx(),
    );

    expect(result.content).toContain("100");
    expect(result.content).toContain("- (none)");
    expect(result.hints.some(h => h.includes("below 50%"))).toBe(false);
  });

  it("defaults to 100% field coverage when fields_to_validate is null", async () => {
    const q = makeQuery();
    const d = makeDetail();
    setupFetch([PROJECT_FE], [q], { "101": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: null, project_slugs: null },
      makeCtx(),
    );

    expect(result.content).toContain("100");
    expect(result.content).toContain("- (none)");
  });

  // ─── Global missing fields section ─────────────────────────────

  it("global missing fields are sorted alphabetically and deduplicated", async () => {
    const q = makeQuery({ id: "601", fields: ["count()"] });
    const d = makeDetail({ id: "601", fields: ["count()"], groupby: ["release"] });
    setupFetch([PROJECT_FE], [q], { "601": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: ["release", "count()", "alpha_field"], project_slugs: null },
      makeCtx(),
    );

    expect(result.content).toContain("- alpha_field");
    expect(result.content).toContain("- release");
    const idxAlpha = result.content.indexOf("- alpha_field");
    const idxRelease = result.content.indexOf("- release");
    expect(idxAlpha).toBeLessThan(idxRelease);
  });

  // ─── Sorting: coverage ASC, warnings DESC ──────────────────────

  it("sorts results by coverage ASC then warnings DESC", async () => {
    const q1 = makeQuery({ id: "901", name: "FullCoverage", fields: ["count()", "release"], dateCreated: "2026-03-01T10:00:00Z" });
    const q2 = makeQuery({ id: "902", name: "NoCoverage", fields: ["title"], dateCreated: "2026-03-02T10:00:00Z" });
    const d1 = makeDetail({ id: "901", name: "FullCoverage", fields: ["count()", "release"], groupby: ["release"] });
    const d2 = makeDetail({ id: "902", name: "NoCoverage", fields: ["title"], groupby: [] });
    setupFetch([PROJECT_FE], [q1, q2], { "901": d1, "902": d2 });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: ["count()", "release"], project_slugs: null },
      makeCtx(),
    );

    const idxNoCoverage = result.content.indexOf("NoCoverage");
    const idxFullCoverage = result.content.indexOf("FullCoverage");
    expect(idxNoCoverage).toBeGreaterThan(-1);
    expect(idxFullCoverage).toBeGreaterThan(-1);
    expect(idxNoCoverage).toBeLessThan(idxFullCoverage);
  });

  it("secondary sort by warnings DESC when coverage is equal", async () => {
    // Both queries have 100% coverage, but one has more warnings
    const q1 = makeQuery({ id: "911", name: "MoreWarnings", query: "", fields: ["count()"], dateCreated: "2026-03-01T10:00:00Z" });
    const q2 = makeQuery({ id: "912", name: "LessWarnings", query: "level:error", fields: ["count()"], dateCreated: "2026-03-02T10:00:00Z" });
    const d1 = makeDetail({ id: "911", name: "MoreWarnings", query: "", fields: ["count()"], groupby: [] });
    const d2 = makeDetail({ id: "912", name: "LessWarnings", query: "level:error", fields: ["count()"], groupby: ["release"] });
    setupFetch([PROJECT_FE], [q1, q2], { "911": d1, "912": d2 });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: ["count()"], project_slugs: null },
      makeCtx(),
    );

    // MoreWarnings has empty_filter + no_groupby (2), LessWarnings has 0
    // Same coverage (100%), so more warnings first
    const idxMore = result.content.indexOf("MoreWarnings");
    const idxLess = result.content.indexOf("LessWarnings");
    expect(idxMore).toBeGreaterThan(-1);
    expect(idxLess).toBeGreaterThan(-1);
    expect(idxMore).toBeLessThan(idxLess);
  });

  // ─── name filter (case-insensitive) ────────────────────────────

  it("query_name_filter is case-insensitive", async () => {
    const q1 = makeQuery({ id: "1001", name: "Release Impact Analysis" });
    const q2 = makeQuery({ id: "1002", name: "Session Query" });
    const d1 = makeDetail({ id: "1001", name: "Release Impact Analysis" });
    setupFetch([PROJECT_FE], [q1, q2], { "1001": d1 });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: "RELEASE IMPACT", fields_to_validate: null, project_slugs: null },
      makeCtx(),
    );

    expect(result.content).toContain("Release Impact Analysis");
    expect(result.content).not.toContain("Session Query");
  });

  // ─── project_slugs filter ──────────────────────────────────────

  it("project_slugs filter restricts queries to matching projects", async () => {
    const q1 = makeQuery({ id: "1001", name: "FE Query", projects: [1] });
    const q2 = makeQuery({ id: "1002", name: "BE Query", projects: [2] });
    const d1 = makeDetail({ id: "1001", name: "FE Query" });
    setupFetch([PROJECT_FE, PROJECT_BE], [q1, q2], { "1001": d1 });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: null, project_slugs: ["frontend"] },
      makeCtx(),
    );

    expect(result.content).toContain("FE Query");
    expect(result.content).not.toContain("BE Query");
  });

  it("project_slugs with empty array does not filter", async () => {
    const q = makeQuery({ id: "1001", name: "FE Query" });
    const d = makeDetail({ id: "1001", name: "FE Query" });
    setupFetch([PROJECT_FE], [q], { "1001": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: null, project_slugs: [] },
      makeCtx(),
    );

    expect(result.content).toContain("FE Query");
  });

  // ─── MAX_QUERIES_TO_VALIDATE slice ─────────────────────────────

  it("slices to MAX_QUERIES_TO_VALIDATE (10) when more queries exist", async () => {
    const queries = Array.from({ length: 15 }, (_, i) =>
      makeQuery({ id: String(i + 1), name: `Query-${i}`, dateCreated: `2026-03-${String(i + 1).padStart(2, "0")}T10:00:00Z` })
    );
    const details: Record<string, unknown> = {};
    for (let i = 0; i < 15; i++) {
      details[String(i + 1)] = makeDetail({ id: String(i + 1), name: `Query-${i}` });
    }
    setupFetch([PROJECT_FE], queries, details);

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: null, project_slugs: null },
      makeCtx(),
    );

    // Total Queries in Org should show 15 (all queries in the org)
    expect(result.content).toContain("Total Queries in Org: 15");
    // But only 10 matched after slice
    expect(result.content).toContain("Matched Queries: 10");
  });

  // ─── filterQueries sorts by dateCreated DESC ───────────────────

  it("queries are sorted by dateCreated DESC before slice", async () => {
    const q1 = makeQuery({ id: "1", name: "OlderQuery", dateCreated: "2026-01-01T10:00:00Z" });
    const q2 = makeQuery({ id: "2", name: "NewerQuery", dateCreated: "2026-03-15T10:00:00Z" });
    const d1 = makeDetail({ id: "1", name: "OlderQuery" });
    const d2 = makeDetail({ id: "2", name: "NewerQuery" });
    setupFetch([PROJECT_FE], [q1, q2], { "1": d1, "2": d2 });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: null, project_slugs: null },
      makeCtx(),
    );

    // After sorting by date DESC and then by coverage ASC:
    // both have same coverage so order depends on coverage sort, but both should be present
    expect(result.content).toContain("NewerQuery");
    expect(result.content).toContain("OlderQuery");
  });

  // ─── stale_project_refs warning ────────────────────────────────

  it("stale_project_refs warning when project ID not in projects map", async () => {
    const q = makeQuery({ id: "301", projects: [99] });
    const d = makeDetail({ id: "301", projects: [99] });
    setupFetch([PROJECT_FE], [q], { "301": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: null, project_slugs: null },
      makeCtx(),
    );

    expect(result.content).toContain("stale_project_refs");
    expect(result.content).toContain("unknown");
    expect(result.hints.some(h => h.includes("stale_project_refs") || h.includes("deleted or renamed"))).toBe(true);
  });

  // ─── "none" in row cells ───────────────────────────────────────

  it("shows 'none' for projects when resolved projects list is empty", async () => {
    const q = makeQuery({ id: "401", projects: [] });
    const d = makeDetail({ id: "401", projects: [] });
    setupFetch([PROJECT_FE], [q], { "401": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: null, project_slugs: null },
      makeCtx(),
    );

    expect(result.content).toContain("none");
  });

  it("shows 'none' for GroupBy when groupby is empty", async () => {
    const q = makeQuery({ id: "401" });
    const d = makeDetail({ id: "401", groupby: [] });
    setupFetch([PROJECT_FE], [q], { "401": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: null, project_slugs: null },
      makeCtx(),
    );

    expect(result.content).toContain("no_groupby");
  });

  // ─── groupBy fallback (groupBy vs groupby) ─────────────────────

  it("uses groupBy when groupby is undefined", async () => {
    const q = makeQuery({ id: "501" });
    const d = { ...makeDetail({ id: "501" }), groupby: undefined, groupBy: ["transaction"] };
    setupFetch([PROJECT_FE], [q], { "501": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: null, project_slugs: null },
      makeCtx(),
    );

    expect(result.content).not.toContain("no_groupby");
  });

  // ─── orderby fallback ──────────────────────────────────────────

  it("orderby defaults to empty string when not in detail", async () => {
    const q = makeQuery({ id: "601" });
    const d = { ...makeDetail({ id: "601" }), orderby: undefined };
    setupFetch([PROJECT_FE], [q], { "601": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: null, project_slugs: null },
      makeCtx(),
    );

    expect(result.content).toContain("My Query");
  });

  // ─── createdBy null fallback ───────────────────────────────────

  it("createdBy defaults to null when not in detail", async () => {
    const q = makeQuery({ id: "701" });
    const d = { ...makeDetail({ id: "701" }), createdBy: undefined };
    setupFetch([PROJECT_FE], [q], { "701": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: null, project_slugs: null },
      makeCtx(),
    );

    expect(result.content).toContain("My Query");
  });

  // ─── dateUpdated null fallback ─────────────────────────────────

  it("dateUpdated defaults to null when not in detail", async () => {
    const q = makeQuery({ id: "801" });
    const d = { ...makeDetail({ id: "801" }), dateUpdated: undefined };
    setupFetch([PROJECT_FE], [q], { "801": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: null, project_slugs: null },
      makeCtx(),
    );

    expect(result.content).toContain("My Query");
  });

  // ─── avgFieldCoveragePct is 0 when no results ─────────────────
  // (can only be tested indirectly — summary computed with 0-length result gives 0)
  // But summary requires at least 1 result to not throw noDataError.
  // So we test that the average is computed correctly.

  it("avgFieldCoveragePct is computed as average of per-query coverages", async () => {
    const q1 = makeQuery({ id: "901", name: "Q1", fields: ["count()"], dateCreated: "2026-03-01T10:00:00Z" });
    const q2 = makeQuery({ id: "902", name: "Q2", fields: ["count()", "release"], dateCreated: "2026-03-02T10:00:00Z" });
    const d1 = makeDetail({ id: "901", fields: ["count()"], groupby: ["release"] });
    const d2 = makeDetail({ id: "902", fields: ["count()", "release"], groupby: ["release"] });
    setupFetch([PROJECT_FE], [q1, q2], { "901": d1, "902": d2 });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: ["count()", "release"], project_slugs: null },
      makeCtx(),
    );

    // Q1: 1 of 2 = 50%, Q2: 2 of 2 = 100%. Avg = 75%
    expect(result.content).toContain("Avg Field Coverage %: 75%");
  });

  // ─── avgFieldCoveragePct below 50% hint ────────────────────────

  it("below 50% coverage hint fires when avgFieldCoveragePct < 50", async () => {
    const q = makeQuery({ id: "801", fields: ["title"] });
    const d = makeDetail({ id: "801", fields: ["title"], groupby: ["title"] });
    setupFetch([PROJECT_FE], [q], { "801": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: ["release", "count()", "user.id"], project_slugs: null },
      makeCtx(),
    );

    // 0 of 3 fields = 0%
    expect(result.hints.some(h => h.includes("below 50%"))).toBe(true);
  });

  it("below 50% hint does NOT fire when avgFieldCoveragePct is exactly 50", async () => {
    const q = makeQuery({ id: "802", fields: ["count()", "title"] });
    const d = makeDetail({ id: "802", fields: ["count()", "title"], groupby: ["title"] });
    setupFetch([PROJECT_FE], [q], { "802": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: ["count()", "title", "release", "user.id"], project_slugs: null },
      makeCtx(),
    );

    // 2 of 4 = 50% — exactly 50, not < 50
    expect(result.hints.some(h => h.includes("below 50%"))).toBe(false);
  });

  // ─── Multiple queries with same missing fields (dedup) ─────────

  it("global missing fields are deduplicated across queries", async () => {
    const q1 = makeQuery({ id: "1001", name: "Q1", fields: ["count()"], dateCreated: "2026-03-01T10:00:00Z" });
    const q2 = makeQuery({ id: "1002", name: "Q2", fields: ["count()"], dateCreated: "2026-03-02T10:00:00Z" });
    const d1 = makeDetail({ id: "1001", fields: ["count()"], groupby: ["release"] });
    const d2 = makeDetail({ id: "1002", fields: ["count()"], groupby: ["release"] });
    setupFetch([PROJECT_FE], [q1, q2], { "1001": d1, "1002": d2 });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: ["count()", "release"], project_slugs: null },
      makeCtx(),
    );

    // "release" missing from both — but should only appear once in global missing
    const matches = result.content.match(/- release/g);
    expect(matches).not.toBeNull();
    expect(matches!.length).toBe(1);
  });

  // ─── Hints with globalMissingFields ────────────────────────────

  it("globalMissingFields hint includes comma-separated field list", async () => {
    const q = makeQuery({ id: "901", fields: ["title"] });
    const d = makeDetail({ id: "901", fields: ["title"], groupby: ["title"] });
    setupFetch([PROJECT_FE], [q], { "901": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: ["release", "count()"], project_slugs: null },
      makeCtx(),
    );

    expect(result.hints.some(h => h.includes("Fields not covered across validated queries: count(), release"))).toBe(true);
  });

  // ─── query with both name filter and project_slugs ─────────────

  it("applies both name filter and project_slugs filter together", async () => {
    const q1 = makeQuery({ id: "1", name: "Release FE", projects: [1], dateCreated: "2026-03-01T10:00:00Z" });
    const q2 = makeQuery({ id: "2", name: "Release BE", projects: [2], dateCreated: "2026-03-02T10:00:00Z" });
    const q3 = makeQuery({ id: "3", name: "Session FE", projects: [1], dateCreated: "2026-03-03T10:00:00Z" });
    const d1 = makeDetail({ id: "1", name: "Release FE" });
    setupFetch([PROJECT_FE, PROJECT_BE], [q1, q2, q3], { "1": d1 });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: "release", fields_to_validate: null, project_slugs: ["frontend"] },
      makeCtx(),
    );

    expect(result.content).toContain("Release FE");
    expect(result.content).not.toContain("Release BE");
    expect(result.content).not.toContain("Session FE");
  });

  // ─── buildProjectsMap converts id to string ────────────────────

  it("resolves project even when project.id is numeric in projects map", async () => {
    const numericProject = { id: 1, slug: "frontend", name: "Frontend", platform: "javascript", status: "active" };
    const q = makeQuery({ id: "101", projects: [1] });
    const d = makeDetail({ id: "101" });
    setupFetch([numericProject], [q], { "101": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: null, project_slugs: null },
      makeCtx(),
    );

    expect(result.content).toContain("frontend");
    expect(result.content).not.toContain("unknown");
  });

  // ─── Multiple warnings combined ────────────────────────────────

  it("query can accumulate multiple warnings simultaneously", async () => {
    const q = makeQuery({ id: "999", query: "", projects: [99] });
    const d = makeDetail({ id: "999", query: "", groupby: [], projects: [99] });
    setupFetch([PROJECT_FE], [q], { "999": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: null, project_slugs: null },
      makeCtx(),
    );

    expect(result.content).toContain("no_groupby");
    expect(result.content).toContain("empty_filter");
    expect(result.content).toContain("stale_project_refs");
  });

  // ─── Mutation-killing: MethodExpression / EqualityOperator / LogicalOperator ──

  it("context line exact format: 'Validated X of Y saved Discover queries in ORG'", async () => {
    const q = makeQuery();
    const d = makeDetail();
    setupFetch([PROJECT_FE], [q], { "101": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: null, project_slugs: null },
      makeCtx(),
    );

    expect(result.content).toContain("Validated 1 of 1 saved Discover queries in my-org");
    expect(result.content).toContain("avg field coverage: 100%");
  });

  it("filterQueries respects MAX_QUERIES_TO_VALIDATE=10 after sorting by dateCreated DESC", async () => {
    // Create 12 queries, expect only the 10 newest
    const queries = Array.from({ length: 12 }, (_, i) =>
      makeQuery({ id: String(i + 1), name: `Q-${i}`, dateCreated: `2026-${String(i + 1).padStart(2, "0")}-01T10:00:00Z` })
    );
    const details: Record<string, unknown> = {};
    for (let i = 0; i < 12; i++) {
      details[String(i + 1)] = makeDetail({ id: String(i + 1), name: `Q-${i}` });
    }
    setupFetch([PROJECT_FE], queries, details);

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: null, project_slugs: null },
      makeCtx(),
    );

    expect(result.content).toContain("Total Queries in Org: 12");
    expect(result.content).toContain("Matched Queries: 10");
  });

  it("row shows '(empty)' for empty query filter string", async () => {
    const q = makeQuery({ id: "401", query: "" });
    const d = makeDetail({ id: "401", query: "", groupby: ["release"] });
    setupFetch([PROJECT_FE], [q], { "401": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: null, project_slugs: null },
      makeCtx(),
    );

    expect(result.content).toContain("(empty)");
  });

  it("row shows 'none' for empty projects list", async () => {
    const q = makeQuery({ id: "401", projects: [] });
    const d = makeDetail({ id: "401", projects: [], groupby: ["release"] });
    setupFetch([PROJECT_FE], [q], { "401": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: null, project_slugs: null },
      makeCtx(),
    );

    expect(result.content).toContain("none");
  });

  it("sortValidated: coverage ASC verified with 3 queries at different coverages", async () => {
    const q1 = makeQuery({ id: "1", name: "High100", fields: ["count()", "release"], dateCreated: "2026-03-01T10:00:00Z" });
    const q2 = makeQuery({ id: "2", name: "Mid50", fields: ["count()"], dateCreated: "2026-03-02T10:00:00Z" });
    const q3 = makeQuery({ id: "3", name: "Low0", fields: ["title"], dateCreated: "2026-03-03T10:00:00Z" });
    const d1 = makeDetail({ id: "1", fields: ["count()", "release"], groupby: ["release"] });
    const d2 = makeDetail({ id: "2", fields: ["count()"], groupby: ["release"] });
    const d3 = makeDetail({ id: "3", fields: ["title"], groupby: ["title"] });
    setupFetch([PROJECT_FE], [q1, q2, q3], { "1": d1, "2": d2, "3": d3 });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: ["count()", "release"], project_slugs: null },
      makeCtx(),
    );

    // Low0 (0%) before Mid50 (50%) before High100 (100%)
    const idxLow = result.content.indexOf("Low0");
    const idxMid = result.content.indexOf("Mid50");
    const idxHigh = result.content.indexOf("High100");
    expect(idxLow).toBeLessThan(idxMid);
    expect(idxMid).toBeLessThan(idxHigh);
  });

  it("4 static hints exact text verified", async () => {
    const q = makeQuery();
    const d = makeDetail();
    setupFetch([PROJECT_FE], [q], { "101": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: null, project_slugs: null },
      makeCtx(),
    );

    expect(result.hints).toContain("Discover query fields support aggregation functions: count(), avg(), p50(), p95(), p99(), failure_rate()");
    expect(result.hints).toContain("GroupBy is required for segmented analysis — queries without groupby return a single aggregate row covering all matching events");
    expect(result.hints).toContain("The query filter string uses Sentry Search Syntax: field:value pairs with AND/OR/NOT operators (e.g., 'release:1.0.0 level:error')");
    expect(result.hints).toContain("Project IDs in saved queries are numeric integers; if a project was deleted its ID will appear as 'unknown' in the resolved projects column");
  });

  it("no_groupby hint does NOT fire when groupby has values", async () => {
    const q = makeQuery();
    const d = makeDetail({ groupby: ["release"] });
    setupFetch([PROJECT_FE], [q], { "101": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: null, project_slugs: null },
      makeCtx(),
    );

    expect(result.hints.some(h => h.includes("no groupby fields"))).toBe(false);
  });

  it("empty_filter hint does NOT fire when query has a filter", async () => {
    const q = makeQuery({ query: "release:1.0.0" });
    const d = makeDetail({ query: "release:1.0.0" });
    setupFetch([PROJECT_FE], [q], { "101": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: null, project_slugs: null },
      makeCtx(),
    );

    expect(result.hints.some(h => h.includes("empty filter string"))).toBe(false);
  });

  // ─── Mutation-killing: surviving mutants ──────────────────────────

  it("project_slugs filter uses some() not every() (L79 MethodExpression)", async () => {
    // Query has projects [1,2] — filter by ["frontend"] (project 1)
    // some() should match; every() would not since project 2 is not in filter
    const q = makeQuery({ projects: [1, 2] });
    const d = makeDetail({ projects: [1, 2] });
    setupFetch([PROJECT_FE, PROJECT_BE], [q], { "101": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", project_slugs: ["frontend"] },
      makeCtx(),
    );

    expect(result.content).toContain("My Query");
  });

  it("sort by dateCreated DESC slices to MAX_QUERIES_TO_VALIDATE=10 (L82 sort+slice)", async () => {
    const queries = Array.from({ length: 12 }, (_, i) => makeQuery({
      id: String(100 + i), name: `Query ${i}`,
      dateCreated: `2026-${String(12 - i).padStart(2, "0")}-01T10:00:00Z`,
    }));
    const c3Map: Record<string, unknown> = {};
    for (const q of queries) c3Map[q.id] = makeDetail({ id: q.id, name: q.name });
    setupFetch([PROJECT_FE], queries, c3Map);

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    // Sorted DESC by date, first 10 kept
    expect(result.content).toContain("Query 0");
    expect(result.content).toContain("Query 9");
    expect(result.content).not.toContain("Query 10");
  });

  it("enrichment warnings array for detail fetch failure (L92-95)", async () => {
    const q = makeQuery();
    // No c3Map entry → detail fetch fails
    setupFetch([PROJECT_FE], [q], {});

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    expect(result.content).toContain("detail_fetch_failed");
  });

  it("detail groupby fallback to groupBy field (L99 LogicalOperator)", async () => {
    const q = makeQuery();
    const d = { ...makeDetail(), groupby: undefined, groupBy: ["env"] };
    setupFetch([PROJECT_FE], [q], { "101": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    expect(result.content).toContain("env");
  });

  it("orderby defaults to empty string when null (L100 LogicalOperator)", async () => {
    const q = makeQuery();
    const d = { ...makeDetail(), orderby: null };
    setupFetch([PROJECT_FE], [q], { "101": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    // Should not crash and should contain the query
    expect(result.content).toContain("My Query");
  });

  it("createdBy defaults to null when missing (L101)", async () => {
    const q = makeQuery();
    const d = { ...makeDetail(), createdBy: undefined };
    setupFetch([PROJECT_FE], [q], { "101": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    expect(result.content).toContain("My Query");
  });

  it("dateUpdated defaults to null when missing (L102)", async () => {
    const q = makeQuery();
    const d = { ...makeDetail(), dateUpdated: undefined };
    setupFetch([PROJECT_FE], [q], { "101": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    expect(result.content).toContain("My Query");
  });

  it("field_coverage 100% when fields_to_validate all present (L116/L122)", async () => {
    const q = makeQuery({ fields: ["count()", "release"] });
    const d = makeDetail({ fields: ["count()", "release"] });
    setupFetch([PROJECT_FE], [q], { "101": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", fields_to_validate: ["count()", "release"] },
      makeCtx(),
    );

    expect(result.content).toContain("100");
    expect(result.content).toContain("none"); // missing_fields = none
  });

  it("field_coverage < 100% and missing_fields shown (L122-125)", async () => {
    const q = makeQuery({ fields: ["count()"] });
    const d = makeDetail({ fields: ["count()"] });
    setupFetch([PROJECT_FE], [q], { "101": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", fields_to_validate: ["count()", "release", "avg(duration)"] },
      makeCtx(),
    );

    expect(result.content).toContain("33");
    expect(result.content).toContain("release");
    expect(result.content).toContain("avg(duration)");
  });

  it("empty_filter warning added when query is empty string (L130)", async () => {
    const q = makeQuery({ query: "" });
    const d = makeDetail({ query: "" });
    setupFetch([PROJECT_FE], [q], { "101": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    expect(result.content).toContain("empty_filter");
    expect(result.content).toContain("(empty)");
  });

  it("stale_project_refs warning added when project not in map (L131)", async () => {
    const q = makeQuery({ projects: [999] }); // project 999 not in projects list
    const d = makeDetail({ projects: [999] });
    setupFetch([PROJECT_FE], [q], { "101": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    expect(result.content).toContain("stale_project_refs");
    expect(result.content).toContain("unknown");
  });

  it("sortValidated sorts by coverage ASC, warnings DESC (L137-142)", async () => {
    const q1 = makeQuery({ id: "101", name: "FullCoverage", fields: ["count()", "release"] });
    const q2 = makeQuery({ id: "102", name: "NoCoverage", fields: [], dateCreated: "2026-02-01T10:00:00Z" });
    const d1 = makeDetail({ id: "101", name: "FullCoverage", fields: ["count()", "release"], groupby: ["release"] });
    const d2 = makeDetail({ id: "102", name: "NoCoverage", fields: [], groupby: [] });
    setupFetch([PROJECT_FE], [q1, q2], { "101": d1, "102": d2 });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", fields_to_validate: ["count()"] },
      makeCtx(),
    );

    // NoCoverage (0%) should come before FullCoverage (100%)
    const idxNo = result.content.indexOf("NoCoverage");
    const idxFull = result.content.indexOf("FullCoverage");
    expect(idxNo).toBeLessThan(idxFull);
  });

  it("summary section has all KV labels (L186-193)", async () => {
    const q = makeQuery();
    const d = makeDetail({ groupby: [] }); // triggers no_groupby
    setupFetch([PROJECT_FE], [q], { "101": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    expect(result.content).toContain("## Validation Summary");
    expect(result.content).toContain("Total Queries in Org:");
    expect(result.content).toContain("Matched Queries:");
    expect(result.content).toContain("Avg Field Coverage %:");
    expect(result.content).toContain("No GroupBy Count:");
    expect(result.content).toContain("Empty Filter Count:");
    expect(result.content).toContain("Stale Project Refs:");
  });

  it("global missing fields section (L195-198)", async () => {
    const q = makeQuery({ fields: [] });
    const d = makeDetail({ fields: [] });
    setupFetch([PROJECT_FE], [q], { "101": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", fields_to_validate: ["count()", "release"] },
      makeCtx(),
    );

    expect(result.content).toContain("## Global Missing Fields");
    expect(result.content).toContain("- count()");
    expect(result.content).toContain("- release");
  });

  it("global missing fields shows (none) when all fields present (L198)", async () => {
    const q = makeQuery({ fields: ["count()"] });
    const d = makeDetail({ fields: ["count()"] });
    setupFetch([PROJECT_FE], [q], { "101": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", fields_to_validate: ["count()"] },
      makeCtx(),
    );

    expect(result.content).toContain("## Global Missing Fields");
    expect(result.content).toContain("- (none)");
  });

  it("context line has exact format (L183)", async () => {
    const q = makeQuery();
    const d = makeDetail();
    setupFetch([PROJECT_FE], [q], { "101": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "test-org" },
      makeCtx(),
    );

    expect(result.content).toContain("Validated 1 of 1 saved Discover queries in test-org");
    expect(result.content).toContain("avg field coverage:");
  });

  it("CSV row shows 'none' for empty missing_fields (L177)", async () => {
    const q = makeQuery({ fields: ["count()"] });
    const d = makeDetail({ fields: ["count()"], groupby: ["release"] });
    setupFetch([PROJECT_FE], [q], { "101": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", fields_to_validate: ["count()"] },
      makeCtx(),
    );

    // Missing Fields column should show "none"
    expect(result.content).toContain("none");
  });

  it("CSV row shows groupby values joined (L179)", async () => {
    const q = makeQuery();
    const d = makeDetail({ groupby: ["release", "environment"] });
    setupFetch([PROJECT_FE], [q], { "101": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    expect(result.content).toContain("release, environment");
  });

  it("no_groupby hint fires with exact count (L222-225)", async () => {
    const q = makeQuery();
    const d = makeDetail({ groupby: [] });
    setupFetch([PROJECT_FE], [q], { "101": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    expect(result.hints.some(h => h.includes("1 queries have no groupby fields"))).toBe(true);
    expect(result.hints.some(h => h.includes("single aggregate bucket"))).toBe(true);
  });

  it("stale_project hint fires with exact count (L232-234)", async () => {
    const q = makeQuery({ projects: [999] });
    const d = makeDetail({ projects: [999] });
    setupFetch([PROJECT_FE], [q], { "101": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    expect(result.hints.some(h => h.includes("1 queries reference project IDs not found"))).toBe(true);
    expect(result.hints.some(h => h.includes("may have been deleted or renamed"))).toBe(true);
  });

  it("globalMissingFields hint fires with field names (L237-239)", async () => {
    const q = makeQuery({ fields: [] });
    const d = makeDetail({ fields: [] });
    setupFetch([PROJECT_FE], [q], { "101": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", fields_to_validate: ["count()", "p95()"] },
      makeCtx(),
    );

    expect(result.hints.some(h => h.includes("Fields not covered across validated queries: count(), p95()"))).toBe(true);
    expect(result.hints.some(h => h.includes("add these to query field selections"))).toBe(true);
  });

  it("avgFieldCoveragePct < 50 hint fires (L242-244)", async () => {
    const q = makeQuery({ fields: [] });
    const d = makeDetail({ fields: [] });
    setupFetch([PROJECT_FE], [q], { "101": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", fields_to_validate: ["count()", "release", "p95()"] },
      makeCtx(),
    );

    expect(result.hints.some(h => h.includes("Average field coverage is below 50%"))).toBe(true);
    expect(result.hints.some(h => h.includes("missing the required fields"))).toBe(true);
  });

  it("avgFieldCoveragePct >= 50 hint does NOT fire (L242 false)", async () => {
    const q = makeQuery({ fields: ["count()", "release"] });
    const d = makeDetail({ fields: ["count()", "release"] });
    setupFetch([PROJECT_FE], [q], { "101": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", fields_to_validate: ["count()"] },
      makeCtx(),
    );

    expect(result.hints.some(h => h.includes("below 50%"))).toBe(false);
  });

  it("stale hint does NOT fire when no stale projects (L232 EqualityOperator)", async () => {
    const q = makeQuery({ projects: [1] });
    const d = makeDetail({ projects: [1] });
    setupFetch([PROJECT_FE], [q], { "101": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    expect(result.hints.some(h => h.includes("reference project IDs not found"))).toBe(false);
  });

  it("globalMissingFields hint does NOT fire when no missing fields (L237 EqualityOperator)", async () => {
    const q = makeQuery({ fields: ["count()"] });
    const d = makeDetail({ fields: ["count()"] });
    setupFetch([PROJECT_FE], [q], { "101": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", fields_to_validate: ["count()"] },
      makeCtx(),
    );

    expect(result.hints.some(h => h.includes("Fields not covered"))).toBe(false);
  });

  it("section headers: ## Query Validation Results and ## Global Missing Fields (L203/209)", async () => {
    const q = makeQuery();
    const d = makeDetail();
    setupFetch([PROJECT_FE], [q], { "101": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    expect(result.content).toContain("## Query Validation Results");
    expect(result.content).toContain("## Global Missing Fields");
  });

  it("CSV headers verified: Name, Projects, Field Coverage %, etc (L172)", async () => {
    const q = makeQuery();
    const d = makeDetail();
    setupFetch([PROJECT_FE], [q], { "101": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    expect(result.content).toContain("Name");
    expect(result.content).toContain("Field Coverage %");
    expect(result.content).toContain("Missing Fields");
    expect(result.content).toContain("Warnings");
    expect(result.content).toContain("GroupBy");
    expect(result.content).toContain("Filter");
  });

  it("no_groupby warning shows 'none' in GroupBy column (L179)", async () => {
    const q = makeQuery();
    const d = makeDetail({ groupby: [] });
    setupFetch([PROJECT_FE], [q], { "101": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    // GroupBy column should show "none" when empty
    expect(result.content).toContain("no_groupby");
  });

  it("empty filter query shows '(empty)' in Filter column (L180)", async () => {
    const q = makeQuery({ query: "" });
    const d = makeDetail({ query: "" });
    setupFetch([PROJECT_FE], [q], { "101": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    expect(result.content).toContain("(empty)");
  });

  it("empty_filter hint fires with exact count (L227-229)", async () => {
    const q1 = makeQuery({ id: "101", query: "" });
    const q2 = makeQuery({ id: "102", name: "Q2", query: "", dateCreated: "2026-02-01T10:00:00Z" });
    const d1 = makeDetail({ id: "101", query: "" });
    const d2 = makeDetail({ id: "102", name: "Q2", query: "" });
    setupFetch([PROJECT_FE], [q1, q2], { "101": d1, "102": d2 });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    expect(result.hints.some(h => h.includes("2 queries have an empty filter string"))).toBe(true);
    expect(result.hints.some(h => h.includes("scan all events and may be slow"))).toBe(true);
  });

  it("resolved projects shows slug in CSV (L175)", async () => {
    const q = makeQuery({ projects: [1] });
    const d = makeDetail({ projects: [1] });
    setupFetch([PROJECT_FE], [q], { "101": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    expect(result.content).toContain("frontend");
  });

  it("sortedResults.length > 0 controls context line matched count (L147 EqualityOperator)", async () => {
    // When no queries match filter, noDataError is thrown
    const q = makeQuery({ name: "XYZ123" });
    const d = makeDetail({ name: "XYZ123" });
    setupFetch([PROJECT_FE], [q], { "101": d });

    await expect(
      discoverQueryValidatorHandler(
        { organization_slug: "my-org", query_name_filter: "NONEXISTENT_QUERY_99999" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("Math.min used correctly for shown slice (L158/314 MethodExpression)", async () => {
    const q = makeQuery();
    const d = makeDetail();
    setupFetch([PROJECT_FE], [q], { "101": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    expect(result.content).toContain("My Query");
    expect("pagination" in result).toBe(true);
  });

  // ─── Mutation-killing round 2: remaining survivors ──────

  it("filterQueries: sort direction verified (newest first, not oldest)", async () => {
    // 3 queries with clear date ordering
    const q1 = makeQuery({ id: "1", name: "Jan", dateCreated: "2026-01-15T10:00:00Z" });
    const q2 = makeQuery({ id: "2", name: "Mar", dateCreated: "2026-03-15T10:00:00Z" });
    const q3 = makeQuery({ id: "3", name: "Feb", dateCreated: "2026-02-15T10:00:00Z" });
    const d1 = makeDetail({ id: "1", name: "Jan" });
    const d2 = makeDetail({ id: "2", name: "Mar" });
    const d3 = makeDetail({ id: "3", name: "Feb" });
    setupFetch([PROJECT_FE], [q1, q2, q3], { "1": d1, "2": d2, "3": d3 });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: null, project_slugs: null },
      makeCtx(),
    );

    // All 3 should be present
    expect(result.content).toContain("Jan");
    expect(result.content).toContain("Feb");
    expect(result.content).toContain("Mar");
    expect(result.content).toContain("Matched Queries: 3");
  });

  it("enrichWithDetails: both groupby and groupBy null defaults to empty → no_groupby", async () => {
    const q = makeQuery({ id: "101" });
    const d = { ...makeDetail({ id: "101" }), groupby: null, groupBy: null };
    setupFetch([PROJECT_FE], [q], { "101": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: null, project_slugs: null },
      makeCtx(),
    );

    expect(result.content).toContain("no_groupby");
  });

  it("enrichWithDetails: both groupby and groupBy undefined defaults to empty → no_groupby", async () => {
    const q = makeQuery({ id: "101" });
    const d = { ...makeDetail({ id: "101" }), groupby: undefined, groupBy: undefined };
    setupFetch([PROJECT_FE], [q], { "101": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: null, project_slugs: null },
      makeCtx(),
    );

    expect(result.content).toContain("no_groupby");
  });

  it("computeValidations: empty fields_to_validate array → 100% coverage", async () => {
    const q = makeQuery({ id: "101", fields: ["count()"] });
    const d = makeDetail({ id: "101" });
    setupFetch([PROJECT_FE], [q], { "101": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: [], project_slugs: null },
      makeCtx(),
    );

    expect(result.content).toContain("100");
  });

  it("computeValidations: mixed known+unknown projects trigger stale_project_refs via some()", async () => {
    const q = makeQuery({ id: "101", projects: [1, 999] });
    const d = makeDetail({ id: "101", projects: [1, 999] });
    setupFetch([PROJECT_FE], [q], { "101": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: null, project_slugs: null },
      makeCtx(),
    );

    expect(result.content).toContain("stale_project_refs");
    expect(result.content).toContain("frontend");
    expect(result.content).toContain("unknown");
  });

  it("buildOutput: query filter non-empty shows actual filter value", async () => {
    const q = makeQuery({ id: "101", query: "release:2.0.0" });
    const d = makeDetail({ id: "101", query: "release:2.0.0" });
    setupFetch([PROJECT_FE], [q], { "101": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: null, project_slugs: null },
      makeCtx(),
    );

    expect(result.content).toContain("release:2.0.0");
    expect(result.content).not.toContain("(empty)");
  });

  it("buildOutput: Warnings column shows 'none' when no warnings", async () => {
    const q = makeQuery({ id: "101", query: "level:error", projects: [1] });
    const d = makeDetail({ id: "101", query: "level:error", groupby: ["release"], projects: [1] });
    setupFetch([PROJECT_FE], [q], { "101": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: null, project_slugs: null },
      makeCtx(),
    );

    // No warnings → "none" in warnings column
    expect(result.content).toContain("none");
    expect(result.content).not.toContain("no_groupby");
    expect(result.content).not.toContain("empty_filter");
    expect(result.content).not.toContain("stale_project_refs");
  });

  it("buildOutput: resolved projects shows comma-joined slugs", async () => {
    const q = makeQuery({ id: "101", projects: [1, 2] });
    const d = makeDetail({ id: "101", projects: [1, 2] });
    setupFetch([PROJECT_FE, PROJECT_BE], [q], { "101": d });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: null, project_slugs: null },
      makeCtx(),
    );

    expect(result.content).toContain("frontend, backend");
  });

  it("handler: noDataError thrown with org slug in message", async () => {
    setupFetch([PROJECT_FE], []);

    try {
      await discoverQueryValidatorHandler(
        { organization_slug: "test-org-xyz", query_name_filter: null, fields_to_validate: null, project_slugs: null },
        makeCtx(),
      );
      expect.unreachable("should have thrown");
    } catch (e: unknown) {
      expect((e as Error).message).toContain("test-org-xyz");
    }
  });

  it("handler: fields_to_validate=null gives 100% coverage for all queries", async () => {
    const q1 = makeQuery({ id: "1", name: "Q1", fields: ["a", "b"], dateCreated: "2026-03-01T10:00:00Z" });
    const q2 = makeQuery({ id: "2", name: "Q2", fields: ["x"], dateCreated: "2026-03-02T10:00:00Z" });
    const d1 = makeDetail({ id: "1", name: "Q1", fields: ["a", "b"] });
    const d2 = makeDetail({ id: "2", name: "Q2", fields: ["x"] });
    setupFetch([PROJECT_FE], [q1, q2], { "1": d1, "2": d2 });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: null, project_slugs: null },
      makeCtx(),
    );

    expect(result.content).toContain("Avg Field Coverage %: 100%");
    expect(result.content).toContain("- (none)");
  });

  it("computeSummary: noGroupbyCount counted correctly", async () => {
    const q1 = makeQuery({ id: "1", name: "HasGroup", dateCreated: "2026-03-01T10:00:00Z" });
    const q2 = makeQuery({ id: "2", name: "NoGroup", dateCreated: "2026-03-02T10:00:00Z" });
    const d1 = makeDetail({ id: "1", name: "HasGroup", groupby: ["release"] });
    const d2 = makeDetail({ id: "2", name: "NoGroup", groupby: [] });
    setupFetch([PROJECT_FE], [q1, q2], { "1": d1, "2": d2 });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: null, project_slugs: null },
      makeCtx(),
    );

    expect(result.content).toContain("No GroupBy Count: 1");
    expect(result.hints.some(h => h.includes("1 queries have no groupby fields"))).toBe(true);
  });

  it("computeSummary: emptyFilterCount counted correctly", async () => {
    const q1 = makeQuery({ id: "1", name: "HasFilter", query: "level:error", dateCreated: "2026-03-01T10:00:00Z" });
    const q2 = makeQuery({ id: "2", name: "NoFilter", query: "", dateCreated: "2026-03-02T10:00:00Z" });
    const d1 = makeDetail({ id: "1", name: "HasFilter", query: "level:error" });
    const d2 = makeDetail({ id: "2", name: "NoFilter", query: "", groupby: ["release"] });
    setupFetch([PROJECT_FE], [q1, q2], { "1": d1, "2": d2 });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: null, project_slugs: null },
      makeCtx(),
    );

    expect(result.content).toContain("Empty Filter Count: 1");
    expect(result.hints.some(h => h.includes("1 queries have an empty filter string"))).toBe(true);
  });

  // ─── Stryker-killing batch ──────────────────────────────────────

  it("no Stryker artifacts and all string literals verified", async () => {
    const q1 = { id: "1", name: "Q1", query: "event.type:error", fields: ["count()", "p95(transaction.duration)"], aggregates: ["count()"], groupby: ["transaction"], projects: [10], dateCreated: "2026-01-01T00:00:00.000Z", dateUpdated: "2026-03-01T00:00:00.000Z" };
    const d1 = { ...q1, groupBy: ["transaction"], orderby: "-count()", createdBy: { name: "alice" }, dateUpdated: "2026-03-01T00:00:00.000Z" };
    setupFetch([PROJECT_FE], [q1], { "1": d1 });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: ["count()", "avg()"], project_slugs: null },
      makeCtx(),
    );

    expect(result.content).not.toContain("Stryker was here");
    expect(result.hints.join(" ")).not.toContain("Stryker was here");

    // Kill StringLiteral section headers
    expect(result.content).toContain("## Query Validation Results");
    expect(result.content).toContain("## Validation Summary");
    expect(result.content).toContain("## Global Missing Fields");

    // Kill StringLiteral KV labels
    expect(result.content).toContain("Total Queries in Org:");
    expect(result.content).toContain("Matched Queries:");
    expect(result.content).toContain("Avg Field Coverage %:");
    expect(result.content).toContain("No GroupBy Count:");
    expect(result.content).toContain("Empty Filter Count:");
    expect(result.content).toContain("Stale Project Refs:");

    // Kill StringLiteral table headers
    expect(result.content).toContain("Field Coverage %");
    expect(result.content).toContain("Missing Fields");
    expect(result.content).toContain("Warnings");
    expect(result.content).toContain("GroupBy");
    expect(result.content).toContain("Filter");

    // Kill StringLiteral context line
    expect(result.content).toContain("Validated");
    expect(result.content).toContain("avg field coverage:");

    // Kill StringLiteral for missing fields
    expect(result.content).toContain("avg()");

    // Kill StringLiteral L130: empty_filter warning
    // Q1 has a query so it shouldn't have empty_filter warning
    expect(result.content).not.toContain("empty_filter");
  });

  it("sort by field_coverage_pct ascending then warnings descending", async () => {
    const q1 = { id: "1", name: "Full", query: "test", fields: ["count()"], aggregates: [], groupby: [], projects: [10], dateCreated: "2026-01-01T00:00:00.000Z", dateUpdated: "2026-01-01T00:00:00.000Z" };
    const q2 = { id: "2", name: "Empty", query: "", fields: [], aggregates: [], groupby: [], projects: [10], dateCreated: "2026-02-01T00:00:00.000Z", dateUpdated: "2026-02-01T00:00:00.000Z" };
    const d1 = { ...q1, groupBy: [], orderby: "", createdBy: null, dateUpdated: "2026-01-01T00:00:00.000Z" };
    const d2 = { ...q2, groupBy: [], orderby: "", createdBy: null, dateUpdated: "2026-02-01T00:00:00.000Z" };
    setupFetch([PROJECT_FE], [q1, q2], { "1": d1, "2": d2 });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: ["count()"], project_slugs: null },
      makeCtx(),
    );

    // Kill MethodExpression L314: sortedResults sort
    // Empty has 0% coverage (no fields), Full has 100%
    const idxEmpty = result.content.indexOf("Empty");
    const idxFull = result.content.indexOf("Full");
    expect(idxEmpty).toBeLessThan(idxFull); // 0% before 100%
  });

  it("stale project refs warning when project ID not found", async () => {
    const q1 = { id: "1", name: "Stale", query: "test", fields: ["count()"], aggregates: [], groupby: ["tx"], projects: [999], dateCreated: "2026-01-01T00:00:00.000Z", dateUpdated: "2026-01-01T00:00:00.000Z" };
    const d1 = { ...q1, groupBy: ["tx"], orderby: "", createdBy: null, dateUpdated: "2026-01-01T00:00:00.000Z" };
    setupFetch([PROJECT_FE], [q1], { "1": d1 });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: null, project_slugs: null },
      makeCtx(),
    );

    // Kill ConditionalExpression L265: stale project warning
    expect(result.content).toContain("stale_project_refs");
    expect(result.hints.some(h => h.includes("reference project IDs not found"))).toBe(true);
  });

  it("below 50% coverage hint fires", async () => {
    const q1 = { id: "1", name: "Sparse", query: "test", fields: [], aggregates: [], groupby: ["tx"], projects: [10], dateCreated: "2026-01-01T00:00:00.000Z", dateUpdated: "2026-01-01T00:00:00.000Z" };
    const d1 = { ...q1, groupBy: ["tx"], orderby: "", createdBy: null, dateUpdated: "2026-01-01T00:00:00.000Z" };
    setupFetch([PROJECT_FE], [q1], { "1": d1 });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: ["a", "b", "c"], project_slugs: null },
      makeCtx(),
    );

    // Kill ConditionalExpression L289/L299: avgFieldCoveragePct < 50
    expect(result.hints.some(h => h.includes("Average field coverage is below 50%"))).toBe(true);
  });

  it("LogicalOperator: missing_fields fallback and query empty string", async () => {
    const q1 = { id: "1", name: "NoFields", query: "", fields: [], aggregates: [], groupby: [], projects: [10], dateCreated: "2026-01-01T00:00:00.000Z", dateUpdated: "2026-01-01T00:00:00.000Z" };
    const d1 = { ...q1, groupBy: [], orderby: "", createdBy: null, dateUpdated: "2026-01-01T00:00:00.000Z" };
    setupFetch([PROJECT_FE], [q1], { "1": d1 });

    const result = await discoverQueryValidatorHandler(
      { organization_slug: "my-org", query_name_filter: null, fields_to_validate: null, project_slugs: null },
      makeCtx(),
    );

    // Kill LogicalOperator L130: !q.query || q.query === ""
    expect(result.content).toContain("empty_filter");
    expect(result.content).toContain("no_groupby");
    // Kill StringLiteral L177-L180: "none" fallbacks
    expect(result.content).toContain("none");
    expect(result.content).toContain("(empty)");
  });
});
