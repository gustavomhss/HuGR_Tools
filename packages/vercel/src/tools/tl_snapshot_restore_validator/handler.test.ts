import { describe, it, expect, vi, afterEach } from "vitest";
import { snapshotRestoreValidatorHandler } from "./handler.js";
import { VercelClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext<VercelClient> {
  return { provider: new VercelClient({ apiToken: "vercel_test_token_for_unit_tests" }), user: { id: "test", plan: "enterprise" as const, scopes: [] }, clock: { now: () => Date.now() } };
}

function mockByUrl(mocks: { snapshot: unknown; sandbox: unknown; files: unknown; commands: unknown }) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : (input as Request).url;
    const method = init?.method ?? "GET";
    const headers = { "Content-Type": "application/json" };
    // fetchSnapshot now calls /v1/sandboxes/snapshots (list) then /v1/sandboxes/snapshots/{id}
    if (url.includes("/snapshots") && !url.includes("/sandboxes/sbx")) {
      // List snapshots or get snapshot by ID
      const snapshotData = mocks.snapshot as Record<string, unknown>;
      if (url.match(/\/snapshots\/[^/]+/)) {
        // GET /v1/sandboxes/snapshots/{snapshotId}
        return new Response(JSON.stringify(mocks.snapshot), { status: 200, headers });
      }
      // GET /v1/sandboxes/snapshots (list)
      return new Response(JSON.stringify({ snapshots: [{ id: "snap_001", ...snapshotData }] }), { status: 200, headers });
    }
    if (url.includes("/snapshot")) return new Response(JSON.stringify(mocks.snapshot), { status: 200, headers });
    // fetchFiles now calls /v1/sandboxes/{id}/fs/read (POST)
    if (url.includes("/fs/read") && method === "POST") return new Response(JSON.stringify(mocks.files), { status: 200, headers });
    if (url.includes("/cmd")) return new Response(JSON.stringify(mocks.commands), { status: 200, headers });
    return new Response(JSON.stringify(mocks.sandbox), { status: 200, headers });
  });
}

describe("snapshotRestoreValidatorHandler", () => {
  it("capture stage failure — corrupt snapshot", async () => {
    globalThis.fetch = mockByUrl({
      snapshot: { sandboxId: "sbx_abc123", status: "error", createdAt: "2026-03-19T10:00:00Z", size: 0, templateId: "tmpl_def456" },
      sandbox: { sandboxId: "sbx_abc123", status: "stopped", templateId: "tmpl_def456", createdAt: "2026-03-19T09:58:00Z", teamId: "team_xyz789" },
      files: { files: [] },
      commands: { commands: [{ cmdId: "cmd_001", cmd: "npm run build", status: "error", exitCode: 1, createdAt: "2026-03-19T09:59:00Z" }] },
    });

    const result = await snapshotRestoreValidatorHandler({ sandbox_id: "sbx_abc123" }, makeCtx());
    expect(result.content).toContain("Diagnosing restore failure for sandbox sbx_abc123");
    expect(result.content).toContain("failure attributed to capture stage");
    expect(result.content).toContain("## Failure Attribution");
    expect(result.content).toContain("## Snapshot Metadata");
    expect(result.content).toContain("## Sandbox Health Status");
    expect(result.content).toContain("## File System State");
    expect(result.content).toContain("## Command History");
    expect(result.content).toContain("Sandbox ID: sbx_abc123");
    expect(result.content).toContain("Failure Stage: capture");
    expect(result.content).toContain("Snapshot Status: error");
    expect(result.content).toContain("Sandbox Status: stopped");
    expect(result.content).toContain("Snapshot Size (bytes): 0");
    expect(result.content).toContain("Template ID: tmpl_def456");
    expect(result.content).toContain("File Count: 0");
    expect(result.content).toContain("Failed Command Count: 1");
    expect(result.content).toContain("Status: error");
    expect(result.content).toContain("Created At:");
    expect(result.content).toContain("Size (bytes):");
    expect(result.content).toContain("Team ID: team_xyz789");
    expect(result.content).toContain("npm run build");
    expect(result.content).toContain("Command");
    expect(result.content).toContain("Exit Code");
    expect(result.content).toContain("(empty)");
    expect(result.hints.length).toBeGreaterThanOrEqual(4);
    expect(result.hints.some(h => h.includes("Restore failures attributed to 'capture' stage"))).toBe(true);
    expect(result.hints.some(h => h.includes("Restore failures attributed to 'restore' stage"))).toBe(true);
    expect(result.hints.some(h => h.includes("File system state shows zero files"))).toBe(true);
    expect(result.hints.some(h => h.includes("Command history is sorted newest-first"))).toBe(true);
    expect(result.hints.some(h => h.includes("delete the snapshot and re-capture"))).toBe(true);
    expect(result.hints.some(h => h.includes("1 commands failed after restore"))).toBe(true);
    expect(result.hints.some(h => h.includes("sandbox failed to start"))).toBe(false);
    expect(result.hints.some(h => h.includes("Empty file system detected despite non-capture failure"))).toBe(false);
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(50);
    for (const hint of result.hints) { expect(typeof hint).toBe("string"); expect(hint.length).toBeGreaterThan(10); }
    expect(result).toHaveProperty("content");
    expect(result).toHaveProperty("hints");
    expect(result).toHaveProperty("pagination");
  });

  it("restore stage — healthy snapshot, sandbox in error", async () => {
    globalThis.fetch = mockByUrl({
      snapshot: { sandboxId: "sbx_abc123", status: "ok", createdAt: "2026-03-19T08:00:00Z", size: 52428800, templateId: "tmpl_def456" },
      sandbox: { sandboxId: "sbx_abc123", status: "error", templateId: "tmpl_def456", createdAt: "2026-03-19T10:00:00Z", teamId: "team_xyz789" },
      files: { files: [{ path: "/app/index.js", size: 1024, type: "file" }, { path: "/app/package.json", size: 512, type: "file" }] },
      commands: { commands: [] },
    });

    const result = await snapshotRestoreValidatorHandler({ sandbox_id: "sbx_abc123" }, makeCtx());
    expect(result.content).toContain("failure attributed to restore stage");
    expect(result.content).toContain("Failure Stage: restore");
    expect(result.content).toContain("Snapshot Status: ok");
    expect(result.content).toContain("Sandbox Status: error");
    expect(result.content).toContain("Snapshot Size (bytes): 52428800");
    expect(result.content).toContain("File Count: 2");
    expect(result.content).toContain("Failed Command Count: 0");
    expect(result.content).toContain("/app/index.js");
    expect(result.content).toContain("/app/package.json");
    expect(result.content.indexOf("/app/index.js")).toBeLessThan(result.content.indexOf("/app/package.json"));
    expect(result.content).toContain("Path");
    expect(result.content).toContain("Size (bytes)");
    expect(result.content).toContain("Type");
    expect(result.content).toContain("(empty)");
    expect(result.hints.some(h => h.includes("sandbox failed to start"))).toBe(true);
    expect(result.hints.some(h => h.includes("retry the restore or check sandbox template tmpl_def456"))).toBe(true);
    expect(result.hints.some(h => h.includes("delete the snapshot"))).toBe(false);
  });

  it("critical error — snapshot 404 returns feature-not-available result", async () => {
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ error: "Not found" }), { status: 404 }));
    const result = await snapshotRestoreValidatorHandler({ sandbox_id: "sbx_nonexistent" }, makeCtx());
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("unable to complete check");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("partial failure — c3 and c4 return 500", async () => {
    let callCount = 0;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      callCount++;
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : (input as Request).url;
      const headers = { "Content-Type": "application/json" };
      const snapData = { sandboxId: "sbx_abc123", status: "ok", createdAt: "2026-03-19T08:00:00Z", size: 52428800, templateId: "tmpl_def456" };
      if (url.includes("/snapshots") && !url.includes("/sandboxes/sbx")) {
        if (url.match(/\/snapshots\/[^/]+/)) return new Response(JSON.stringify(snapData), { status: 200, headers });
        return new Response(JSON.stringify({ snapshots: [{ id: "snap_001", ...snapData }] }), { status: 200, headers });
      }
      if (url.includes("/snapshot")) return new Response(JSON.stringify(snapData), { status: 200, headers });
      if (url.includes("/fs/read") || url.includes("/cmd")) return new Response("Internal Server Error", { status: 500 });
      return new Response(JSON.stringify({ sandboxId: "sbx_abc123", status: "error", templateId: "tmpl_def456", createdAt: "2026-03-19T10:00:00Z", teamId: "team_xyz789" }), { status: 200, headers });
    });

    const result = await snapshotRestoreValidatorHandler({ sandbox_id: "sbx_abc123" }, makeCtx());
    expect(result.content).toContain("restore");
    expect(result.content).toContain("File Count: 0");
    expect(result.content).toContain("Failed Command Count: 0");
    expect(result.hints.some(h => h.includes("Partial data: Commands API(s) unavailable"))).toBe(true);
    expect(result.hints.some(h => h.includes("Empty file system detected despite non-capture failure"))).toBe(true);
    expect(callCount).toBeGreaterThanOrEqual(4);
  });

  it("unknown failure stage — pending snapshot, running sandbox", async () => {
    globalThis.fetch = mockByUrl({
      snapshot: { sandboxId: "sbx_abc123", status: "pending", createdAt: "2026-03-19T10:05:00Z", size: 0, templateId: "tmpl_def456" },
      sandbox: { sandboxId: "sbx_abc123", status: "running", templateId: "tmpl_def456", createdAt: "2026-03-19T10:00:00Z", teamId: "team_xyz789" },
      files: { files: [] },
      commands: { commands: [] },
    });

    const result = await snapshotRestoreValidatorHandler({ sandbox_id: "sbx_abc123" }, makeCtx());
    expect(result.content).toContain("failure attributed to unknown stage");
    expect(result.content).toContain("Failure Stage: unknown");
    expect(result.content).toContain("Snapshot Status: pending");
    expect(result.content).toContain("Sandbox Status: running");
    expect(result.hints.some(h => h.includes("delete the snapshot"))).toBe(false);
    expect(result.hints.some(h => h.includes("sandbox failed to start"))).toBe(false);
  });

  it("commands with non-zero exit code are counted as failed", async () => {
    globalThis.fetch = mockByUrl({
      snapshot: { sandboxId: "sbx_cmd", status: "ok", createdAt: "2026-03-19T10:00:00Z", size: 1024, templateId: "tmpl_cmd" },
      sandbox: { sandboxId: "sbx_cmd", status: "error", templateId: "tmpl_cmd", createdAt: "2026-03-19T10:00:00Z", teamId: "team_cmd" },
      files: { files: [] },
      commands: { commands: [
        { cmdId: "c1", cmd: "npm install", status: "ok", exitCode: 0, createdAt: "2026-03-19T10:01:00Z" },
        { cmdId: "c2", cmd: "npm test", status: "ok", exitCode: 1, createdAt: "2026-03-19T10:02:00Z" },
        { cmdId: "c3", cmd: "npm run build", status: "error", exitCode: null, createdAt: "2026-03-19T10:03:00Z" },
      ] },
    });

    const result = await snapshotRestoreValidatorHandler({ sandbox_id: "sbx_cmd" }, makeCtx());
    expect(result.content).toContain("Failed Command Count: 2");
    expect(result.hints.some(h => h.includes("2 commands failed after restore"))).toBe(true);
    expect(result.content).toContain("Command");
    expect(result.content).toContain("Status");
    expect(result.content).toContain("Exit Code");
    expect(result.content).toContain("Created At");
    expect(result.content.indexOf("npm run build")).toBeLessThan(result.content.indexOf("npm test"));
    expect(result.content.indexOf("npm test")).toBeLessThan(result.content.indexOf("npm install"));
  });

  it("files are sorted alphabetically by path", async () => {
    globalThis.fetch = mockByUrl({
      snapshot: { sandboxId: "sbx_fs", status: "ok", createdAt: "2026-03-19T10:00:00Z", size: 1024, templateId: "tmpl_fs" },
      sandbox: { sandboxId: "sbx_fs", status: "error", templateId: "tmpl_fs", createdAt: "2026-03-19T10:00:00Z", teamId: "team_fs" },
      files: { files: [{ path: "/z_last.txt", size: 100, type: "file" }, { path: "/a_first.txt", size: 200, type: "file" }, { path: "/m_middle.txt", size: 150, type: "file" }] },
      commands: { commands: [] },
    });

    const result = await snapshotRestoreValidatorHandler({ sandbox_id: "sbx_fs" }, makeCtx());
    expect(result.content).toContain("File Count: 3");
    expect(result.content.indexOf("/a_first.txt")).toBeLessThan(result.content.indexOf("/m_middle.txt"));
    expect(result.content.indexOf("/m_middle.txt")).toBeLessThan(result.content.indexOf("/z_last.txt"));
  });

  it("team_id is passed to fetch calls when provided", async () => {
    let capturedUrls: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : (input as Request).url;
      capturedUrls.push(url);
      const headers = { "Content-Type": "application/json" };
      const snapData = { sandboxId: "sbx_t", status: "ok", createdAt: "2026-03-19T10:00:00Z", size: 100, templateId: "tmpl_t" };
      if (url.includes("/snapshots") && !url.includes("/sandboxes/sbx")) {
        if (url.match(/\/snapshots\/[^/]+/)) return new Response(JSON.stringify(snapData), { status: 200, headers });
        return new Response(JSON.stringify({ snapshots: [{ id: "snap_001", ...snapData }] }), { status: 200, headers });
      }
      if (url.includes("/snapshot")) return new Response(JSON.stringify(snapData), { status: 200, headers });
      if (url.includes("/fs/read")) return new Response(JSON.stringify({ files: [] }), { status: 200, headers });
      if (url.includes("/cmd")) return new Response(JSON.stringify({ commands: [] }), { status: 200, headers });
      return new Response(JSON.stringify({ sandboxId: "sbx_t", status: "running", templateId: "tmpl_t", createdAt: "2026-03-19T10:00:00Z", teamId: "team_pass" }), { status: 200, headers });
    });

    await snapshotRestoreValidatorHandler({ sandbox_id: "sbx_t", team_id: "team_pass" }, makeCtx());
    for (const url of capturedUrls) { expect(url).toContain("teamId=team_pass"); }
  });

  it("total and shown are computed from files + commands", async () => {
    globalThis.fetch = mockByUrl({
      snapshot: { sandboxId: "sbx_totals", status: "ok", createdAt: "2026-03-19T10:00:00Z", size: 1024, templateId: "tmpl_t" },
      sandbox: { sandboxId: "sbx_totals", status: "error", templateId: "tmpl_t", createdAt: "2026-03-19T10:00:00Z", teamId: "team_t" },
      files: { files: [{ path: "/a.txt", size: 100, type: "file" }, { path: "/b.txt", size: 200, type: "file" }] },
      commands: { commands: [{ cmdId: "c1", cmd: "ls", status: "ok", exitCode: 0, createdAt: "2026-03-19T10:01:00Z" }] },
    });

    const result = await snapshotRestoreValidatorHandler({ sandbox_id: "sbx_totals" }, makeCtx());
    expect(result.content).toContain("File Count: 2");
    expect(result.content).toContain("/a.txt");
    expect(result.content).toContain("/b.txt");
    expect(result.content).toContain("ls");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
  });
});
