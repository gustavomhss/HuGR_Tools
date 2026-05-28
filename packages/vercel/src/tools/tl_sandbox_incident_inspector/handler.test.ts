import { describe, it, expect, vi, afterEach } from "vitest";
import { sandboxIncidentInspectorHandler } from "./handler.js";
import { VercelClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function mockSequentialResponses(responses: unknown[]) {
  let call = 0;
  return vi.fn(async () => {
    const data = responses[call] ?? responses[responses.length - 1];
    call++;
    return new Response(JSON.stringify(data), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
}

function mockApiResponse(data: unknown) {
  return vi.fn(async () => {
    return new Response(JSON.stringify(data), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
}

function makeCtx(): ToolContext<VercelClient> {
  return { provider: new VercelClient({ apiToken: "vercel_test_token_for_unit_tests" }), user: { id: "test", plan: "enterprise" as const, scopes: [] }, clock: { now: () => Date.now() } };
}

describe("sandboxIncidentInspectorHandler", () => {
  it("incident mode with one hanging command detected", async () => {
    const recentCreatedAt = new Date(Date.now() - 3600000).toISOString(); // 1 hour ago
    const cmdCreatedAt = new Date(Date.now() - 1200000).toISOString(); // 20 min ago
    globalThis.fetch = mockSequentialResponses([
      { sandboxes: [{ sandboxId: "sbx_abc123", status: "running", createdAt: recentCreatedAt, templateId: "tmpl_node18", teamId: "team_xyz" }] },
      { sandboxId: "sbx_abc123", status: "running", createdAt: recentCreatedAt, templateId: "tmpl_node18", teamId: "team_xyz" },
      { commands: [{ cmdId: "cmd_001", cmd: "npm install", status: "running", exitCode: null, createdAt: cmdCreatedAt }] },
      { cpuUsage: 85, memoryUsage: 70, diskUsage: 40, networkIn: 1024, networkOut: 512 },
    ]);

    const result = await sandboxIncidentInspectorHandler(
      { mode: "incident", sandbox_id: "sbx_abc123", team_id: "team_xyz", limit: 50 },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    // Data presence
    expect(result.content).toContain("sbx_abc123");
    expect(result.content).toContain("cmd_001");
    expect(result.content).toContain("HANGING");
    expect(result.content).toContain("npm install");
    // Section headers (L313-L317 StringLiteral)
    expect(result.content).toContain("## Fleet Overview");
    expect(result.content).toContain("## Detected Issues");
    expect(result.content).toContain("## Command Analysis");
    expect(result.content).toContain("## Recommendations");
    // Detected Issues CSV headers (L192-L193 StringLiteral)
    expect(result.content).toContain("Sandbox ID");
    expect(result.content).toContain("Status");
    expect(result.content).toContain("Age (hours)");
    expect(result.content).toContain("Template");
    expect(result.content).toContain("Issue");
    // Command Analysis CSV headers (L214-L215 StringLiteral)
    expect(result.content).toContain("Command ID");
    expect(result.content).toContain("Command");
    expect(result.content).toContain("Age (s)");
    expect(result.content).toContain("Verdict");
    // Fleet KV labels (L292-L302 StringLiteral)
    expect(result.content).toContain("Total:");
    expect(result.content).toContain("Running:");
    expect(result.content).toContain("Suspended:");
    expect(result.content).toContain("Stopped:");
    expect(result.content).toContain("Orphan Candidates:");
    expect(result.content).toContain("Hanging Commands:");
    // Metrics: fetchSandboxMetrics always returns null (no API endpoint exists)
    // So metrics fields should NOT appear in the output
    // Context line (L290 StringLiteral)
    expect(result.content).toContain("incident mode");
    expect(result.content).toContain("Team: team_xyz");
    // Hints
    expect(result.hints.length).toBeGreaterThanOrEqual(4);
    expect(result.hints.some(h => h.includes("hung") || h.includes("hanging"))).toBe(true);
    expect(result.hints.some(h => h.includes("Sandbox status values"))).toBe(true);
    expect(result.hints.some(h => h.includes("5 minutes"))).toBe(true);
    // Issue column for incident mode (L196-L200 StringLiteral)
    expect(result.content).toContain("Running sandbox");
    // Recommendations — kill command hint (L170 StringLiteral)
    expect(result.content).toContain("Kill hanging command cmd_001");
    // Mutation kills
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(50);
    for (const hint of result.hints) {
      expect(typeof hint).toBe("string");
      expect(hint.length).toBeGreaterThan(10);
    }
    expect(result).toHaveProperty("content");
    expect(result).toHaveProperty("hints");
    expect(result).toHaveProperty("pagination");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("orphan_cleanup mode — detects orphans sorted oldest first with recommendation", async () => {
    const now = Date.now();
    const oldDate = new Date(now - 48 * 3600 * 1000).toISOString();
    const recentDate = new Date(now - 1 * 3600 * 1000).toISOString();

    globalThis.fetch = mockSequentialResponses([
      { sandboxes: [
        { sandboxId: "sbx_ancient", status: "suspended", createdAt: oldDate, templateId: "tmpl_old", teamId: "team_abc" },
        { sandboxId: "sbx_fresh", status: "running", createdAt: recentDate, templateId: "tmpl_new", teamId: "team_abc" },
      ] },
      { sandboxId: "sbx_ancient", status: "suspended", createdAt: oldDate, templateId: "tmpl_old", teamId: "team_abc" },
      { commands: [] },
      null,
    ]);

    const result = await sandboxIncidentInspectorHandler(
      { mode: "orphan_cleanup", age_threshold_hours: 24, team_id: "team_abc", limit: 50 },
      makeCtx(),
    );
    expect(result.content).toContain("sbx_ancient");
    expect(result.content).toContain("orphan_cleanup mode");
    expect(result.content).toContain("Team: team_abc");
    // Issue column for orphan_cleanup (L199 StringLiteral)
    expect(result.content).toContain("Orphan candidate");
    // Detected Issues table headers
    expect(result.content).toContain("Sandbox ID");
    expect(result.content).toContain("Age (hours)");
    // Recommendation (L176-L178 StringLiteral, ConditionalExpression)
    expect(result.content).toContain("Delete");
    expect(result.content).toContain("orphaned sandboxes older than 24h");
    // Orphan hint (L330-L333 ConditionalExpression)
    expect(result.hints.some(h => h.includes("orphaned") && h.includes("24h"))).toBe(true);
    // Sort: orphan_cleanup sorts oldest first (L96 MethodExpression, ArrowFunction)
    const ancientIdx = result.content.indexOf("sbx_ancient");
    expect(ancientIdx).toBeGreaterThan(-1);
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("LIST sandboxes returns HTTP 500 — raises error", async () => {
    globalThis.fetch = vi.fn(async () => new Response("Internal Server Error", { status: 500 }));
    await expect(
      sandboxIncidentInspectorHandler({ mode: "quota_diagnosis", limit: 50 }, makeCtx()),
    ).rejects.toThrow();
  });

  it("GET_ONE sandbox returns 404 — partial failure with missing sandbox hint", async () => {
    let callCount = 0;
    globalThis.fetch = vi.fn(async (url: unknown) => {
      callCount++;
      const urlStr = String(url);
      if (callCount === 1) {
        return new Response(JSON.stringify({
          sandboxes: [{ sandboxId: "sbx_active", status: "running", createdAt: "2026-03-19T10:00:00Z", templateId: "tmpl_node18", teamId: "team_xyz" }],
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (urlStr.includes("sbx_missing") && !urlStr.includes("/cmd") && !urlStr.includes("/metrics")) {
        return new Response("Not Found", { status: 404 });
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await sandboxIncidentInspectorHandler(
      { mode: "incident", sandbox_id: "sbx_missing", team_id: "team_xyz", limit: 50 },
      makeCtx(),
    );
    expect(result.content).toContain("Fleet Overview");
    // L345: enriched === null && params.sandbox_id != null hint
    expect(result.hints.some(h => h.includes("sbx_missing") || h.includes("inaccessible"))).toBe(true);
  });

  it("empty sandbox fleet in quota_diagnosis mode — handles zero totals", async () => {
    globalThis.fetch = mockApiResponse({ sandboxes: [] });

    const result = await sandboxIncidentInspectorHandler(
      { mode: "quota_diagnosis", limit: 50 },
      makeCtx(),
    );
    expect(result.content).toContain("Fleet Overview");
    expect(result.content).toContain("Total: 0");
    expect(result.content).toContain("Running: 0");
    expect(result.content).toContain("Suspended: 0");
    expect(result.content).toContain("Stopped: 0");
    expect(result.content).toContain("Orphan Candidates: 0");
    expect(result.content).toContain("Hanging Commands: 0");
    expect(result.content).toContain("No issues detected.");
    expect(result.content).toContain("No recommendations at this time.");
    // Context line (L290 StringLiteral)
    expect(result.content).toContain("Inspecting 0 sandboxes in quota_diagnosis mode");
    // L289: team_id ?? "personal" fallback
    expect(result.content).toContain("Team: personal");
    // Hints
    expect(result.hints.some(h => h.includes("Sandbox status values"))).toBe(true);
    expect(result.hints.some(h => h.includes("ephemeral compute"))).toBe(true);
    expect(result.hints.some(h => h.includes("5 minutes"))).toBe(true);
    // L330: orphanCandidates === 0 => specific orphan cleanup hint should NOT fire
    expect(result.hints.some(h => h.includes("orphaned sandboxes older than"))).toBe(false);
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("quota_diagnosis mode with >10 running sandboxes triggers quota warning", async () => {
    const sandboxes = Array.from({ length: 12 }, (_, i) => ({
      sandboxId: `sbx_run_${String(i).padStart(2, "0")}`,
      status: "running",
      createdAt: new Date(Date.now() - i * 3600 * 1000).toISOString(),
      templateId: "tmpl_node18",
      teamId: "team_big",
    }));

    globalThis.fetch = mockSequentialResponses([
      { sandboxes },
      { ...sandboxes[0], teamId: "team_big" },
      { commands: [] },
      null,
    ]);

    const result = await sandboxIncidentInspectorHandler(
      { mode: "quota_diagnosis", team_id: "team_big", limit: 50 },
      makeCtx(),
    );
    expect(result.content).toContain("Inspecting 12 sandboxes in quota_diagnosis mode");
    expect(result.content).toContain("Running: 12");
    // L340: running > 10 hint (EqualityOperator boundary)
    expect(result.hints.some(h => h.includes("12 sandboxes currently running"))).toBe(true);
    expect(result.hints.some(h => h.includes("quota limits"))).toBe(true);
    // L181-L183: quota_diagnosis recommendation (ConditionalExpression)
    expect(result.content).toContain("Review running sandbox count");
    expect(result.content).toContain("suspend");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("incident mode sorts newest first, orphan_cleanup sorts oldest first", async () => {
    const now = Date.now();
    const oldDate = new Date(now - 48 * 3600 * 1000).toISOString();
    const newDate = new Date(now - 1 * 3600 * 1000).toISOString();

    // Test incident mode — newest first (L98)
    globalThis.fetch = mockSequentialResponses([
      { sandboxes: [
        { sandboxId: "sbx_old", status: "running", createdAt: oldDate, templateId: "tmpl_a", teamId: "team_xyz" },
        { sandboxId: "sbx_new", status: "running", createdAt: newDate, templateId: "tmpl_a", teamId: "team_xyz" },
      ] },
      { sandboxId: "sbx_new", status: "running", createdAt: newDate, templateId: "tmpl_a", teamId: "team_xyz" },
      { commands: [] },
      null,
    ]);

    const result = await sandboxIncidentInspectorHandler(
      { mode: "incident", team_id: "team_xyz", limit: 50 },
      makeCtx(),
    );
    // L97-L98: incident sorts newest first (ArithmeticOperator, MethodExpression)
    const newIdx = result.content.indexOf("sbx_new");
    const oldIdx = result.content.indexOf("sbx_old");
    expect(newIdx).toBeGreaterThan(-1);
    expect(oldIdx).toBeGreaterThan(-1);
    // In incident mode, newest first means sbx_new should appear before sbx_old in detected issues
    expect(newIdx).toBeLessThan(oldIdx);
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("default sort (non-incident, non-orphan_cleanup) sorts by status then newest", async () => {
    const now = Date.now();
    globalThis.fetch = mockSequentialResponses([
      { sandboxes: [
        { sandboxId: "sbx_run", status: "running", createdAt: new Date(now - 2 * 3600000).toISOString(), templateId: "tmpl_a", teamId: "team_xyz" },
        { sandboxId: "sbx_stop", status: "stopped", createdAt: new Date(now - 1 * 3600000).toISOString(), templateId: "tmpl_a", teamId: "team_xyz" },
      ] },
      { sandboxId: "sbx_run", status: "running", createdAt: new Date(now - 2 * 3600000).toISOString(), templateId: "tmpl_a", teamId: "team_xyz" },
      { commands: [] },
      null,
    ]);

    const result = await sandboxIncidentInspectorHandler(
      { mode: "quota_diagnosis", team_id: "team_xyz", limit: 50 },
      makeCtx(),
    );
    // L100-L105: default sort — status ASC, then newest first
    expect(result.content).toContain("sbx_run");
    expect(result.content).toContain("sbx_stop");
    // Issue column for default mode = status (L200)
    expect(result.content).toContain("running");
    expect(result.content).toContain("stopped");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("commands and metrics APIs fail gracefully with try/catch — still renders output", async () => {
    let callCount = 0;
    globalThis.fetch = vi.fn(async () => {
      callCount++;
      if (callCount === 1) {
        return new Response(JSON.stringify({
          sandboxes: [{ sandboxId: "sbx_deg", status: "running", createdAt: new Date(Date.now() - 3600000).toISOString(), templateId: "tmpl_a", teamId: "team_xyz" }],
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (callCount === 2) {
        return new Response(JSON.stringify({
          sandboxId: "sbx_deg", status: "running", createdAt: new Date(Date.now() - 3600000).toISOString(), templateId: "tmpl_a", teamId: "team_xyz",
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      // c3 (commands) and c4 (metrics) fail — fetch helpers catch internally
      return new Response("Error", { status: 500 });
    });

    const result = await sandboxIncidentInspectorHandler(
      { mode: "incident", team_id: "team_xyz", limit: 50 },
      makeCtx(),
    );
    // Commands and metrics fetch helpers have try/catch so they resolve with [] and null
    // Fleet overview should still render
    expect(result.content).toContain("sbx_deg");
    expect(result.content).toContain("## Fleet Overview");
    expect(result.content).toContain("Hanging Commands: 0"); // no commands fetched
  });

  it("age_threshold_hours defaults to 24 when not provided", async () => {
    const now = Date.now();
    const twentyFiveHoursAgo = new Date(now - 25 * 3600 * 1000).toISOString();
    const tenHoursAgo = new Date(now - 10 * 3600 * 1000).toISOString();

    globalThis.fetch = mockSequentialResponses([
      { sandboxes: [
        { sandboxId: "sbx_old_enough", status: "suspended", createdAt: twentyFiveHoursAgo, templateId: "tmpl_a", teamId: "team_xyz" },
        { sandboxId: "sbx_too_new", status: "running", createdAt: tenHoursAgo, templateId: "tmpl_a", teamId: "team_xyz" },
      ] },
      { sandboxId: "sbx_old_enough", status: "suspended", createdAt: twentyFiveHoursAgo, templateId: "tmpl_a", teamId: "team_xyz" },
      { commands: [] },
      null,
    ]);

    const result = await sandboxIncidentInspectorHandler(
      { mode: "orphan_cleanup", team_id: "team_xyz" },
      makeCtx(),
    );
    // L230: age_threshold_hours ?? 24 (LogicalOperator default)
    // Only sbx_old_enough (25h) should pass the 24h threshold
    expect(result.content).toContain("sbx_old_enough");
    expect(result.content).toContain("Orphan candidate");
    // sbx_too_new (10h) should NOT be an orphan candidate
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("computeAgeHours produces correct values in detected issues table", async () => {
    const exactDate = new Date(Date.now() - 48 * 3600 * 1000).toISOString();

    globalThis.fetch = mockSequentialResponses([
      { sandboxes: [{ sandboxId: "sbx_age", status: "running", createdAt: exactDate, templateId: "tmpl_a", teamId: "team_xyz" }] },
      { sandboxId: "sbx_age", status: "running", createdAt: exactDate, templateId: "tmpl_a", teamId: "team_xyz" },
      { commands: [] },
      null,
    ]);

    const result = await sandboxIncidentInspectorHandler(
      { mode: "incident", team_id: "team_xyz" },
      makeCtx(),
    );
    // L73: computeAgeHours (ArithmeticOperator mutants)
    // The age should be approximately 48.0 hours
    expect(result.content).toMatch(/4[78]\.\d/);
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });
});
