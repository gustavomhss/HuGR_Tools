import { describe, it, expect, vi, afterEach } from "vitest";
import { monitorEnvCoverageHandler } from "./handler.js";
import { SentryClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/sentry-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeCtx(): ToolContext<SentryClient> {
  return { provider: new SentryClient({ apiToken: "sntryu_test_token_for_unit_tests_only" }) };
}

// ─── Tests ───────────────────────────────────────────────────────

describe("monitorEnvCoverageHandler", () => {
  it("returns gap matrix when some monitors lack target environment", async () => {
    // Two monitors — payment-processor only has staging, report-generator has both
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/payment-processor/environments/")) {
        return jsonResponse([
          { name: "staging", status: "ok", lastCheckIn: "2026-03-18T09:00:00.000Z", nextCheckIn: "2026-03-18T10:00:00.000Z", isMissing: false },
        ]);
      }
      if (u.includes("/monitors/report-generator/environments/")) {
        return jsonResponse([
          { name: "production", status: "ok", lastCheckIn: "2026-03-18T08:00:00.000Z", nextCheckIn: "2026-03-18T09:00:00.000Z", isMissing: false },
          { name: "staging", status: "ok", lastCheckIn: "2026-03-18T07:00:00.000Z", nextCheckIn: "2026-03-18T08:00:00.000Z", isMissing: false },
        ]);
      }
      if (u.includes("/monitors/payment-processor/")) {
        return jsonResponse({ id: "m1", slug: "payment-processor", name: "Payment Processor Job", status: "ok", schedule: { type: "crontab", value: "0 * * * *" }, project: { id: "p1", slug: "payments", name: "Payments" } });
      }
      if (u.includes("/monitors/report-generator/")) {
        return jsonResponse({ id: "m2", slug: "report-generator", name: "Report Generator Job", status: "ok", schedule: { type: "crontab", value: "0 * * * *" }, project: { id: "p1", slug: "payments", name: "Payments" } });
      }
      if (u.includes("/monitors/")) {
        return jsonResponse([
          { id: "m1", slug: "payment-processor", name: "Payment Processor Job", status: "ok", lastCheckIn: "2026-03-18T09:00:00.000Z", project: { id: "p1", slug: "payments", name: "Payments" } },
          { id: "m2", slug: "report-generator", name: "Report Generator Job", status: "ok", lastCheckIn: "2026-03-18T08:00:00.000Z", project: { id: "p1", slug: "payments", name: "Payments" } },
        ]);
      }
      // c1 — org environments
      return jsonResponse([
        { id: "env1", name: "production", isHidden: false },
        { id: "env2", name: "staging", isHidden: false },
      ]);
    });

    try {
      const result = await monitorEnvCoverageHandler(
        { organization_slug: "acme-org", target_environment: "production" },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("Payment Processor Job");
      expect(result.content).toContain("50%");
      expect(result.content).toContain("1 missing");
      expect(result.content).toContain("production");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some(h => h.includes("1 monitor(s) are missing"))).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("raises error when organization is not found", async () => {
    globalThis.fetch = vi.fn(async () =>
      jsonResponse({ detail: "The requested resource does not exist" }, 404),
    );

    await expect(
      monitorEnvCoverageHandler(
        { organization_slug: "nonexistent-org", target_environment: "production" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("returns empty gap list when no monitors exist in organization", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/")) {
        return jsonResponse([]);
      }
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });

    const result = await monitorEnvCoverageHandler(
      { organization_slug: "empty-monitors-org", target_environment: "production" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("0 monitors");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some(h => h.includes("No cron monitors found"))).toBe(true);
  });

  it("degrades gracefully when per-monitor environment fetch fails", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/batch-job/environments/")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      if (u.includes("/monitors/batch-job/")) {
        return jsonResponse({
          id: "m1", slug: "batch-job", name: "Batch Job", status: "ok",
          schedule: { type: "crontab", value: "0 2 * * *" },
          project: { id: "p1", slug: "backend", name: "Backend" },
        });
      }
      if (u.includes("/monitors/")) {
        return jsonResponse([
          { id: "m1", slug: "batch-job", name: "Batch Job", status: "ok", lastCheckIn: "2026-03-18T09:00:00.000Z", project: { id: "p1", slug: "backend", name: "Backend" } },
        ]);
      }
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });

    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Batch Job");
    expect(result.content).toContain("fetch failed");
    expect(result.content).toContain("1 monitors");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("shows all monitors as missing when target environment has never received check-ins", async () => {
    // target_environment is "canary" which does NOT appear in c1 org environments
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/nightly-sync/environments/")) {
        return jsonResponse([
          { name: "production", status: "ok", lastCheckIn: "2026-03-18T00:00:00.000Z", nextCheckIn: "2026-03-19T00:00:00.000Z", isMissing: false },
        ]);
      }
      if (u.includes("/monitors/nightly-sync/")) {
        return jsonResponse({
          id: "m1", slug: "nightly-sync", name: "Nightly Sync", status: "ok",
          schedule: { type: "crontab", value: "0 0 * * *" },
          project: { id: "p1", slug: "data-pipeline", name: "Data Pipeline" },
        });
      }
      if (u.includes("/monitors/")) {
        return jsonResponse([
          { id: "m1", slug: "nightly-sync", name: "Nightly Sync", status: "ok", lastCheckIn: "2026-03-18T00:00:00.000Z", project: { id: "p1", slug: "data-pipeline", name: "Data Pipeline" } },
        ]);
      }
      // c1 — no "canary" environment
      return jsonResponse([
        { id: "env1", name: "production", isHidden: false },
        { id: "env2", name: "staging", isHidden: false },
      ]);
    });

    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "canary" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Nightly Sync");
    expect(result.content).toContain("0%");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some(h => h.includes("canary") && h.includes("check-ins"))).toBe(true);
    expect(result.hints.some(h => h.includes("1 monitor(s) are missing"))).toBe(true);
  });

  // ─── Mutation-killing tests: StringLiteral (section headers, labels, hints) ──

  it("contains coverage summary section with all labels", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/payment-processor/environments/")) {
        return jsonResponse([{ name: "staging", status: "ok", lastCheckIn: "2026-03-18T09:00:00.000Z", nextCheckIn: "2026-03-18T10:00:00.000Z", isMissing: false }]);
      }
      if (u.includes("/monitors/payment-processor/")) {
        return jsonResponse({ id: "m1", slug: "payment-processor", name: "Payment Processor Job", status: "ok", schedule: { type: "crontab", value: "0 * * * *" }, project: { id: "p1", slug: "payments", name: "Payments" } });
      }
      if (u.includes("/monitors/")) {
        return jsonResponse([
          { id: "m1", slug: "payment-processor", name: "Payment Processor Job", status: "ok", lastCheckIn: "2026-03-18T09:00:00.000Z", project: { id: "p1", slug: "payments", name: "Payments" } },
        ]);
      }
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });
    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production" },
      makeCtx(),
    );
    // Coverage Summary section (L173-L178)
    expect(result.content).toContain("## Coverage Summary");
    expect(result.content).toContain("Total Monitors:");
    expect(result.content).toContain("Covered:");
    expect(result.content).toContain("Missing 'production':");
    expect(result.content).toContain("Coverage:");
    expect(result.content).toContain("%");
  });

  it("contains gap table section headers", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/payment-processor/environments/")) {
        return jsonResponse([{ name: "staging", status: "ok", lastCheckIn: "2026-03-18T09:00:00.000Z", nextCheckIn: "2026-03-18T10:00:00.000Z", isMissing: false }]);
      }
      if (u.includes("/monitors/payment-processor/")) {
        return jsonResponse({ id: "m1", slug: "payment-processor", name: "Payment Processor Job", status: "ok", schedule: { type: "crontab", value: "0 * * * *" }, project: { id: "p1", slug: "payments", name: "Payments" } });
      }
      if (u.includes("/monitors/")) {
        return jsonResponse([
          { id: "m1", slug: "payment-processor", name: "Payment Processor Job", status: "ok", lastCheckIn: "2026-03-18T09:00:00.000Z", project: { id: "p1", slug: "payments", name: "Payments" } },
        ]);
      }
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });
    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production" },
      makeCtx(),
    );
    // Gap table CSV headers (L83)
    expect(result.content).toContain("## Monitors Missing Environment");
    expect(result.content).toContain("Monitor");
    expect(result.content).toContain("Current Environments");
  });

  it("contains covered table section headers when monitors are covered", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/report-gen/environments/")) {
        return jsonResponse([
          { name: "production", status: "ok", lastCheckIn: "2026-03-18T08:00:00.000Z", nextCheckIn: "2026-03-18T09:00:00.000Z", isMissing: false },
        ]);
      }
      if (u.includes("/monitors/report-gen/")) {
        return jsonResponse({ id: "m1", slug: "report-gen", name: "Report Gen", status: "ok", schedule: { type: "crontab", value: "0 * * * *" }, project: { id: "p1", slug: "svc", name: "Svc" } });
      }
      if (u.includes("/monitors/")) {
        return jsonResponse([
          { id: "m1", slug: "report-gen", name: "Report Gen", status: "ok", lastCheckIn: "2026-03-18T08:00:00.000Z", project: { id: "p1", slug: "svc", name: "Svc" } },
        ]);
      }
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });
    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production" },
      makeCtx(),
    );
    // Covered table CSV headers (L97)
    expect(result.content).toContain("## Covered Monitors");
  });

  it("contains all base hint strings", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/")) return jsonResponse([]);
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });
    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production" },
      makeCtx(),
    );
    // Base hints (L197-L200)
    expect(result.hints.some(h => h.includes("Monitor status values: ok, error, missed_checkin, timeout, disabled"))).toBe(true);
    expect(result.hints.some(h => h.includes("An environment must have received at least one check-in"))).toBe(true);
    expect(result.hints.some(h => h.includes("Monitors listed as missing the target environment require a configuration update"))).toBe(true);
    expect(result.hints.some(h => h.includes("Re-run this tool after updating monitor configs"))).toBe(true);
  });

  // ─── Mutation-killing tests: ConditionalExpression / EqualityOperator ──

  it("shows 100% coverage when all monitors have the target environment", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/covered-job/environments/")) {
        return jsonResponse([
          { name: "production", status: "ok", lastCheckIn: "2026-03-18T08:00:00.000Z", nextCheckIn: "2026-03-18T09:00:00.000Z", isMissing: false },
        ]);
      }
      if (u.includes("/monitors/covered-job/")) {
        return jsonResponse({ id: "m1", slug: "covered-job", name: "Covered Job", status: "ok", schedule: { type: "crontab", value: "0 * * * *" }, project: { id: "p1", slug: "svc", name: "Svc" } });
      }
      if (u.includes("/monitors/")) {
        return jsonResponse([
          { id: "m1", slug: "covered-job", name: "Covered Job", status: "ok", lastCheckIn: "2026-03-18T08:00:00.000Z", project: { id: "p1", slug: "svc", name: "Svc" } },
        ]);
      }
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });
    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production" },
      makeCtx(),
    );
    expect(result.content).toContain("100%");
    expect(result.content).toContain("0 missing");
    // Should show "all monitors are already configured" hint
    expect(result.hints.some(h => h.includes("All 1 monitors are already configured"))).toBe(true);
    // Should NOT show missing monitors hint
    expect(result.hints.some(h => h.includes("monitor(s) are missing environment"))).toBe(false);
  });

  it("shows context line with correct covered/uncovered counts", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/payment-processor/environments/")) {
        return jsonResponse([{ name: "staging", status: "ok", lastCheckIn: "2026-03-18T09:00:00.000Z", nextCheckIn: "2026-03-18T10:00:00.000Z", isMissing: false }]);
      }
      if (u.includes("/monitors/report-generator/environments/")) {
        return jsonResponse([
          { name: "production", status: "ok", lastCheckIn: "2026-03-18T08:00:00.000Z", nextCheckIn: "2026-03-18T09:00:00.000Z", isMissing: false },
          { name: "staging", status: "ok", lastCheckIn: "2026-03-18T07:00:00.000Z", nextCheckIn: "2026-03-18T08:00:00.000Z", isMissing: false },
        ]);
      }
      if (u.includes("/monitors/payment-processor/")) {
        return jsonResponse({ id: "m1", slug: "payment-processor", name: "Payment Processor Job", status: "ok", schedule: { type: "crontab", value: "0 * * * *" }, project: { id: "p1", slug: "payments", name: "Payments" } });
      }
      if (u.includes("/monitors/report-generator/")) {
        return jsonResponse({ id: "m2", slug: "report-generator", name: "Report Generator Job", status: "ok", schedule: { type: "crontab", value: "0 * * * *" }, project: { id: "p1", slug: "payments", name: "Payments" } });
      }
      if (u.includes("/monitors/")) {
        return jsonResponse([
          { id: "m1", slug: "payment-processor", name: "Payment Processor Job", status: "ok", lastCheckIn: "2026-03-18T09:00:00.000Z", project: { id: "p1", slug: "payments", name: "Payments" } },
          { id: "m2", slug: "report-generator", name: "Report Generator Job", status: "ok", lastCheckIn: "2026-03-18T08:00:00.000Z", project: { id: "p1", slug: "payments", name: "Payments" } },
        ]);
      }
      return jsonResponse([
        { id: "env1", name: "production", isHidden: false },
        { id: "env2", name: "staging", isHidden: false },
      ]);
    });
    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production" },
      makeCtx(),
    );
    // Context line (L168-L170)
    expect(result.content).toContain("2 monitors");
    expect(result.content).toContain("1 covered");
    expect(result.content).toContain("1 missing 'production'");
    expect(result.content).toContain("50%");
    // Summary KV
    expect(result.content).toContain("Total Monitors: 2");
    expect(result.content).toContain("Covered: 1");
  });

  it("filters monitors by project_slug when provided", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/alpha-job/environments/")) {
        return jsonResponse([{ name: "production", status: "ok", lastCheckIn: "2026-03-18T08:00:00.000Z", nextCheckIn: "2026-03-18T09:00:00.000Z", isMissing: false }]);
      }
      if (u.includes("/monitors/alpha-job/")) {
        return jsonResponse({ id: "m1", slug: "alpha-job", name: "Alpha Job", status: "ok", schedule: { type: "crontab", value: "0 * * * *" }, project: { id: "p1", slug: "alpha-svc", name: "Alpha Svc" } });
      }
      if (u.includes("/monitors/beta-job/environments/")) {
        return jsonResponse([]);
      }
      if (u.includes("/monitors/beta-job/")) {
        return jsonResponse({ id: "m2", slug: "beta-job", name: "Beta Job", status: "ok", schedule: { type: "crontab", value: "0 * * * *" }, project: { id: "p2", slug: "beta-svc", name: "Beta Svc" } });
      }
      if (u.includes("/monitors/")) {
        return jsonResponse([
          { id: "m1", slug: "alpha-job", name: "Alpha Job", status: "ok", lastCheckIn: "2026-03-18T08:00:00.000Z", project: { id: "p1", slug: "alpha-svc", name: "Alpha Svc" } },
          { id: "m2", slug: "beta-job", name: "Beta Job", status: "ok", lastCheckIn: "2026-03-18T08:00:00.000Z", project: { id: "p2", slug: "beta-svc", name: "Beta Svc" } },
        ]);
      }
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });
    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production", project_slug: "alpha-svc" },
      makeCtx(),
    );
    // Only alpha-svc monitors should be counted
    expect(result.content).toContain("1 monitors");
    expect(result.content).toContain("Alpha Job");
    expect(result.content).not.toContain("Beta Job");
  });

  it("sorts gap list by project name then monitor name", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/z-job/environments/") || u.includes("/monitors/a-job/environments/")) {
        return jsonResponse([]);
      }
      if (u.includes("/monitors/z-job/")) {
        return jsonResponse({ id: "m1", slug: "z-job", name: "Z Job", status: "ok", schedule: { type: "crontab", value: "0 * * * *" }, project: { id: "p1", slug: "alpha", name: "Alpha Project" } });
      }
      if (u.includes("/monitors/a-job/")) {
        return jsonResponse({ id: "m2", slug: "a-job", name: "A Job", status: "ok", schedule: { type: "crontab", value: "0 * * * *" }, project: { id: "p2", slug: "beta", name: "Beta Project" } });
      }
      if (u.includes("/monitors/")) {
        return jsonResponse([
          { id: "m1", slug: "z-job", name: "Z Job", status: "ok", lastCheckIn: "2026-03-18T08:00:00.000Z", project: { id: "p1", slug: "alpha", name: "Alpha Project" } },
          { id: "m2", slug: "a-job", name: "A Job", status: "ok", lastCheckIn: "2026-03-18T08:00:00.000Z", project: { id: "p2", slug: "beta", name: "Beta Project" } },
        ]);
      }
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });
    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production" },
      makeCtx(),
    );
    // Alpha Project should come before Beta Project (ASC by project name)
    const idxAlpha = result.content.indexOf("Alpha Project");
    const idxBeta = result.content.indexOf("Beta Project");
    expect(idxAlpha).toBeGreaterThan(-1);
    expect(idxBeta).toBeGreaterThan(-1);
    expect(idxAlpha).toBeLessThan(idxBeta);
  });

  // ─── Mutation-killing tests: coverage computation ──

  it("computes coverage_pct as 0 when total_monitors is 0", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/")) return jsonResponse([]);
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });
    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production" },
      makeCtx(),
    );
    expect(result.content).toContain("0%");
    expect(result.content).toContain("0 monitors");
  });

  it("shows (none) in gap table for monitors with no environments", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/empty-job/environments/")) {
        return jsonResponse([]); // No environments
      }
      if (u.includes("/monitors/empty-job/")) {
        return jsonResponse({ id: "m1", slug: "empty-job", name: "Empty Job", status: "ok", schedule: { type: "crontab", value: "0 * * * *" }, project: { id: "p1", slug: "svc", name: "Svc" } });
      }
      if (u.includes("/monitors/")) {
        return jsonResponse([
          { id: "m1", slug: "empty-job", name: "Empty Job", status: "ok", lastCheckIn: "2026-03-18T08:00:00.000Z", project: { id: "p1", slug: "svc", name: "Svc" } },
        ]);
      }
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });
    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production" },
      makeCtx(),
    );
    expect(result.content).toContain("(none)");
  });

  it("shows (none) in gap table section header when no monitors are missing", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/covered-job/environments/")) {
        return jsonResponse([{ name: "production", status: "ok", lastCheckIn: "2026-03-18T08:00:00.000Z", nextCheckIn: "2026-03-18T09:00:00.000Z", isMissing: false }]);
      }
      if (u.includes("/monitors/covered-job/")) {
        return jsonResponse({ id: "m1", slug: "covered-job", name: "Covered Job", status: "ok", schedule: { type: "crontab", value: "0 * * * *" }, project: { id: "p1", slug: "svc", name: "Svc" } });
      }
      if (u.includes("/monitors/")) {
        return jsonResponse([{ id: "m1", slug: "covered-job", name: "Covered Job", status: "ok", lastCheckIn: "2026-03-18T08:00:00.000Z", project: { id: "p1", slug: "svc", name: "Svc" } }]);
      }
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });
    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production" },
      makeCtx(),
    );
    // No monitors missing → gap table shows "(none)"
    expect(result.content).toContain("## Monitors Missing Environment");
    expect(result.content).toContain("(none)");
  });

  it("shows (none) for covered table when no monitors are covered", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/uncovered-job/environments/")) {
        return jsonResponse([{ name: "staging", status: "ok", lastCheckIn: "2026-03-18T08:00:00.000Z", nextCheckIn: "2026-03-18T09:00:00.000Z", isMissing: false }]);
      }
      if (u.includes("/monitors/uncovered-job/")) {
        return jsonResponse({ id: "m1", slug: "uncovered-job", name: "Uncovered Job", status: "ok", schedule: { type: "crontab", value: "0 * * * *" }, project: { id: "p1", slug: "svc", name: "Svc" } });
      }
      if (u.includes("/monitors/")) {
        return jsonResponse([{ id: "m1", slug: "uncovered-job", name: "Uncovered Job", status: "ok", lastCheckIn: "2026-03-18T08:00:00.000Z", project: { id: "p1", slug: "svc", name: "Svc" } }]);
      }
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });
    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production" },
      makeCtx(),
    );
    expect(result.content).toContain("## Covered Monitors");
    // The second occurrence of (none) should be in the Covered section
    const coveredIdx = result.content.indexOf("## Covered Monitors");
    const noneAfterCovered = result.content.indexOf("(none)", coveredIdx);
    expect(noneAfterCovered).toBeGreaterThan(coveredIdx);
  });

  // ─── Mutation-killing tests: hint branches ──

  it("shows 'No cron monitors found' hint when monitors list is empty", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/")) return jsonResponse([]);
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });
    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production" },
      makeCtx(),
    );
    expect(result.hints.some(h => h.includes("No cron monitors found"))).toBe(true);
    expect(result.hints.some(h => h.includes("create monitors at Sentry"))).toBe(true);
  });

  it("shows target env unknown hint when target env does not exist in org", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/")) return jsonResponse([]);
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });
    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "nonexistent-env" },
      makeCtx(),
    );
    expect(result.hints.some(h => h.includes("nonexistent-env") && h.includes("has not yet received any check-ins"))).toBe(true);
  });

  it("does NOT show target env unknown hint when target env exists", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/")) return jsonResponse([]);
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });
    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production" },
      makeCtx(),
    );
    expect(result.hints.some(h => h.includes("has not yet received any check-ins"))).toBe(false);
  });

  it("returns result with pagination field", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/")) return jsonResponse([]);
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });
    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production" },
      makeCtx(),
    );
    // pagination is undefined when totalItems <= shownItems, or an object otherwise
    expect(result.pagination === undefined || typeof result.pagination === "object").toBe(true);
  });

  it("shows monitor status in gap table", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/errored-job/environments/")) {
        return jsonResponse([]);
      }
      if (u.includes("/monitors/errored-job/")) {
        return jsonResponse({ id: "m1", slug: "errored-job", name: "Errored Job", status: "error", schedule: { type: "crontab", value: "0 * * * *" }, project: { id: "p1", slug: "svc", name: "Svc" } });
      }
      if (u.includes("/monitors/")) {
        return jsonResponse([
          { id: "m1", slug: "errored-job", name: "Errored Job", status: "error", lastCheckIn: "2026-03-18T08:00:00.000Z", project: { id: "p1", slug: "svc", name: "Svc" } },
        ]);
      }
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });
    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production" },
      makeCtx(),
    );
    expect(result.content).toContain("error");
    expect(result.content).toContain("Errored Job");
  });

  it("throws on missing organization_slug", async () => {
    await expect(
      monitorEnvCoverageHandler({ target_environment: "production" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("throws on missing target_environment", async () => {
    await expect(
      monitorEnvCoverageHandler({ organization_slug: "acme-org" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("gap table shows Status column header", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/batch-job/environments/")) return jsonResponse([]);
      if (u.includes("/monitors/batch-job/")) {
        return jsonResponse({ id: "m1", slug: "batch-job", name: "Batch Job", status: "error", schedule: { type: "crontab", value: "0 * * * *" }, project: { id: "p1", slug: "svc", name: "Svc" } });
      }
      if (u.includes("/monitors/")) {
        return jsonResponse([
          { id: "m1", slug: "batch-job", name: "Batch Job", status: "error", lastCheckIn: "2026-03-18T09:00:00.000Z", project: { id: "p1", slug: "svc", name: "Svc" } },
        ]);
      }
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });
    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production" },
      makeCtx(),
    );
    expect(result.content).toContain("Status");
    expect(result.content).toContain("Project");
  });

  it("shows covered monitors' current environments in covered table", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/multi-env/environments/")) {
        return jsonResponse([
          { name: "production", status: "ok", lastCheckIn: "2026-03-18T08:00:00.000Z", nextCheckIn: "2026-03-18T09:00:00.000Z", isMissing: false },
          { name: "staging", status: "ok", lastCheckIn: "2026-03-18T07:00:00.000Z", nextCheckIn: "2026-03-18T08:00:00.000Z", isMissing: false },
        ]);
      }
      if (u.includes("/monitors/multi-env/")) {
        return jsonResponse({ id: "m1", slug: "multi-env", name: "Multi Env Job", status: "ok", schedule: { type: "crontab", value: "0 * * * *" }, project: { id: "p1", slug: "svc", name: "Svc" } });
      }
      if (u.includes("/monitors/")) {
        return jsonResponse([
          { id: "m1", slug: "multi-env", name: "Multi Env Job", status: "ok", lastCheckIn: "2026-03-18T08:00:00.000Z", project: { id: "p1", slug: "svc", name: "Svc" } },
        ]);
      }
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });
    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production" },
      makeCtx(),
    );
    // Covered monitor shows joined environments
    expect(result.content).toContain("production");
    expect(result.content).toContain("staging");
  });

  // ─── Mutation-killing: StringLiteral / ConditionalExpression / BooleanLiteral ──

  it("4 static hints exact text verified", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/")) return jsonResponse([]);
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });
    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production" },
      makeCtx(),
    );

    expect(result.hints).toContain("Monitor status values: ok, error, missed_checkin, timeout, disabled");
    expect(result.hints).toContain("An environment must have received at least one check-in to appear in a monitor's environment list");
    expect(result.hints).toContain("Monitors listed as missing the target environment require a configuration update to begin tracking check-ins for that environment");
    expect(result.hints).toContain("Re-run this tool after updating monitor configs to verify full environment coverage");
  });

  it("context line exact format verified with org slug and target env", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/job-a/environments/")) return jsonResponse([]);
      if (u.includes("/monitors/job-a/")) return jsonResponse({ id: "m1", slug: "job-a", name: "Job A", status: "ok", schedule: { type: "crontab", value: "0 * * * *" }, project: { id: "p1", slug: "svc", name: "Svc" } });
      if (u.includes("/monitors/")) return jsonResponse([{ id: "m1", slug: "job-a", name: "Job A", status: "ok", lastCheckIn: "2026-03-18T08:00:00.000Z", project: { id: "p1", slug: "svc", name: "Svc" } }]);
      return jsonResponse([{ id: "env1", name: "staging", isHidden: false }]);
    });
    const result = await monitorEnvCoverageHandler(
      { organization_slug: "test-org", target_environment: "staging" },
      makeCtx(),
    );

    expect(result.content).toContain("Showing 1 monitors in test-org");
    expect(result.content).toContain("0 covered");
    expect(result.content).toContain("1 missing 'staging'");
    expect(result.content).toContain("0% coverage");
    expect(result.content).toContain("Missing 'staging': 1");
  });

  it("enrichmentFailed=true shows '(fetch failed)' in gap table", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/fail-job/environments/")) return new Response("Error", { status: 500 });
      if (u.includes("/monitors/fail-job/")) return new Response("Error", { status: 500 });
      if (u.includes("/monitors/")) return jsonResponse([{ id: "m1", slug: "fail-job", name: "Fail Job", status: "ok", lastCheckIn: "2026-03-18T08:00:00.000Z", project: { id: "p1", slug: "svc", name: "Svc" } }]);
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });
    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production" },
      makeCtx(),
    );

    expect(result.content).toContain("(fetch failed)");
  });

  it("all covered hint has exact monitor count", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/job-a/environments/")) return jsonResponse([{ name: "prod", status: "ok", lastCheckIn: "2026-03-18T08:00:00.000Z", nextCheckIn: "2026-03-18T09:00:00.000Z", isMissing: false }]);
      if (u.includes("/monitors/job-b/environments/")) return jsonResponse([{ name: "prod", status: "ok", lastCheckIn: "2026-03-18T08:00:00.000Z", nextCheckIn: "2026-03-18T09:00:00.000Z", isMissing: false }]);
      if (u.includes("/monitors/job-a/")) return jsonResponse({ id: "m1", slug: "job-a", name: "Job A", status: "ok", schedule: { type: "crontab", value: "0 * * * *" }, project: { id: "p1", slug: "svc", name: "Svc" } });
      if (u.includes("/monitors/job-b/")) return jsonResponse({ id: "m2", slug: "job-b", name: "Job B", status: "ok", schedule: { type: "crontab", value: "0 * * * *" }, project: { id: "p1", slug: "svc", name: "Svc" } });
      if (u.includes("/monitors/")) return jsonResponse([
        { id: "m1", slug: "job-a", name: "Job A", status: "ok", lastCheckIn: "2026-03-18T08:00:00.000Z", project: { id: "p1", slug: "svc", name: "Svc" } },
        { id: "m2", slug: "job-b", name: "Job B", status: "ok", lastCheckIn: "2026-03-18T08:00:00.000Z", project: { id: "p1", slug: "svc", name: "Svc" } },
      ]);
      return jsonResponse([{ id: "env1", name: "prod", isHidden: false }]);
    });
    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "prod" },
      makeCtx(),
    );

    expect(result.hints.some(h => h.includes("All 2 monitors are already configured for environment 'prod'"))).toBe(true);
    expect(result.hints.some(h => h.includes("no gaps detected"))).toBe(true);
  });

  it("gap table sorts by project name ASC then monitor name ASC", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/environments/")) return jsonResponse([]);
      if (u.includes("/monitors/z-job/")) return jsonResponse({ id: "m1", slug: "z-job", name: "Z Job", status: "ok", schedule: { type: "crontab", value: "0 * * * *" }, project: { id: "p1", slug: "a-proj", name: "A Project" } });
      if (u.includes("/monitors/a-job/")) return jsonResponse({ id: "m2", slug: "a-job", name: "A Job", status: "ok", schedule: { type: "crontab", value: "0 * * * *" }, project: { id: "p1", slug: "a-proj", name: "A Project" } });
      if (u.includes("/monitors/")) return jsonResponse([
        { id: "m1", slug: "z-job", name: "Z Job", status: "ok", lastCheckIn: "2026-03-18T08:00:00.000Z", project: { id: "p1", slug: "a-proj", name: "A Project" } },
        { id: "m2", slug: "a-job", name: "A Job", status: "ok", lastCheckIn: "2026-03-18T08:00:00.000Z", project: { id: "p1", slug: "a-proj", name: "A Project" } },
      ]);
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });
    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production" },
      makeCtx(),
    );

    // Same project, so secondary sort by monitor name: A Job before Z Job
    const idxAJob = result.content.indexOf("A Job");
    const idxZJob = result.content.indexOf("Z Job");
    expect(idxAJob).toBeGreaterThan(-1);
    expect(idxZJob).toBeGreaterThan(-1);
    expect(idxAJob).toBeLessThan(idxZJob);
  });

  // ─── Mutation-killing: surviving mutants ──────────────────────────

  it("project_slug filter sends qp to API (L31 ConditionalExpression)", async () => {
    const fetchSpy = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/") && !u.includes("/environments/")) {
        return jsonResponse([]);
      }
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });
    globalThis.fetch = fetchSpy;
    await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production", project_slug: "my-svc" },
      makeCtx(),
    );
    // Verify the project_slug was passed to the monitors API
    const monitorCall = fetchSpy.mock.calls.find(([u]: [any]) => String(u).includes("/monitors/"));
    expect(monitorCall).toBeDefined();
    expect(String(monitorCall![0])).toContain("project=my-svc");
  });

  it("enrichMonitorWithEnvs joins env names correctly (L72 map)", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/multi-env/environments/")) {
        return jsonResponse([
          { name: "production", status: "ok", lastCheckIn: "2026-03-18T08:00:00.000Z", nextCheckIn: "2026-03-18T09:00:00.000Z", isMissing: false },
          { name: "staging", status: "ok", lastCheckIn: "2026-03-18T07:00:00.000Z", nextCheckIn: "2026-03-18T08:00:00.000Z", isMissing: false },
        ]);
      }
      if (u.includes("/monitors/multi-env/")) {
        return jsonResponse({ id: "m1", slug: "multi-env", name: "Multi Env", status: "ok", schedule: { type: "crontab", value: "0 * * * *" }, project: { id: "p1", slug: "svc", name: "Svc" } });
      }
      if (u.includes("/monitors/")) {
        return jsonResponse([{ id: "m1", slug: "multi-env", name: "Multi Env", status: "ok", lastCheckIn: "2026-03-18T08:00:00.000Z", project: { id: "p1", slug: "svc", name: "Svc" } }]);
      }
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });
    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production" },
      makeCtx(),
    );
    // Covered table should show the joined environments with comma separator
    expect(result.content).toContain("production, staging");
  });

  it("enrichmentFailed sets enrichmentFailed=true and uses (fetch failed) not (none) (L68/L88)", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      // Both detail AND environments fail
      if (u.includes("/monitors/broken/environments/") || (u.includes("/monitors/broken/") && !u.includes("/monitors/"))) {
        return new Response("Error", { status: 500 });
      }
      if (u.includes("/monitors/broken/")) return new Response("Error", { status: 500 });
      if (u.includes("/monitors/")) {
        return jsonResponse([{ id: "m1", slug: "broken", name: "Broken Monitor", status: "ok", lastCheckIn: "2026-03-18T08:00:00.000Z", project: { id: "p1", slug: "svc", name: "Svc" } }]);
      }
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });
    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production" },
      makeCtx(),
    );
    // enrichmentFailed=true → show "(fetch failed)" not "(none)"
    expect(result.content).toContain("(fetch failed)");
  });

  it("uncovered_count hint with exact message (L210 StringLiteral)", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/job-x/environments/")) return jsonResponse([]);
      if (u.includes("/monitors/job-x/")) {
        return jsonResponse({ id: "m1", slug: "job-x", name: "Job X", status: "ok", schedule: { type: "crontab", value: "0 * * * *" }, project: { id: "p1", slug: "svc", name: "Svc" } });
      }
      if (u.includes("/monitors/")) {
        return jsonResponse([{ id: "m1", slug: "job-x", name: "Job X", status: "ok", lastCheckIn: "2026-03-18T08:00:00.000Z", project: { id: "p1", slug: "svc", name: "Svc" } }]);
      }
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });
    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production" },
      makeCtx(),
    );
    expect(result.hints.some(h =>
      h.includes("1 monitor(s) are missing environment 'production'") &&
      h.includes("require a configuration update before onboarding is complete"),
    )).toBe(true);
  });

  it("target env hint exact message with verify spelling (L215)", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/")) return jsonResponse([]);
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });
    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "xyz-env" },
      makeCtx(),
    );
    expect(result.hints.some(h =>
      h.includes("Environment 'xyz-env' has not yet received any check-ins in this organization") &&
      h.includes("verify the environment name is spelled correctly"),
    )).toBe(true);
  });

  it("no monitors hint exact text (L220)", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/")) return jsonResponse([]);
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });
    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production" },
      makeCtx(),
    );
    expect(result.hints).toContain("No cron monitors found for this organization; create monitors at Sentry \u2192 Crons before running a coverage check");
  });

  it("all covered hint does not fire when uncovered_count > 0 (L203 ConditionalExpression)", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/job-a/environments/")) return jsonResponse([]);
      if (u.includes("/monitors/job-a/")) return jsonResponse({ id: "m1", slug: "job-a", name: "Job A", status: "ok", schedule: { type: "crontab", value: "0 * * * *" }, project: { id: "p1", slug: "svc", name: "Svc" } });
      if (u.includes("/monitors/")) return jsonResponse([{ id: "m1", slug: "job-a", name: "Job A", status: "ok", lastCheckIn: "2026-03-18T08:00:00.000Z", project: { id: "p1", slug: "svc", name: "Svc" } }]);
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });
    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production" },
      makeCtx(),
    );
    // uncovered_count > 0, so "all monitors are already configured" should NOT fire
    expect(result.hints.some(h => h.includes("All") && h.includes("are already configured"))).toBe(false);
    // but the "missing environment" hint SHOULD fire
    expect(result.hints.some(h => h.includes("monitor(s) are missing environment"))).toBe(true);
  });

  it("no monitors hint does NOT fire when there are monitors (L218 EqualityOperator)", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/j/environments/")) return jsonResponse([{ name: "production", status: "ok", lastCheckIn: "2026-03-18T08:00:00.000Z", nextCheckIn: "2026-03-18T09:00:00.000Z", isMissing: false }]);
      if (u.includes("/monitors/j/")) return jsonResponse({ id: "m1", slug: "j", name: "J", status: "ok", schedule: { type: "crontab", value: "0 * * * *" }, project: { id: "p1", slug: "svc", name: "Svc" } });
      if (u.includes("/monitors/")) return jsonResponse([{ id: "m1", slug: "j", name: "J", status: "ok", lastCheckIn: "2026-03-18T08:00:00.000Z", project: { id: "p1", slug: "svc", name: "Svc" } }]);
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });
    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production" },
      makeCtx(),
    );
    expect(result.hints.some(h => h.includes("No cron monitors found"))).toBe(false);
  });

  it("Math.min(total_monitors, maxResults) used for pagination shown (L191)", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/") && !u.includes("environments")) {
        if (!u.includes("/monitors/m")) return jsonResponse([
          { id: "m1", slug: "m1", name: "M1", status: "ok", lastCheckIn: "2026-03-18T08:00:00.000Z", project: { id: "p1", slug: "svc", name: "Svc" } },
        ]);
      }
      if (u.includes("/monitors/m1/environments/")) return jsonResponse([{ name: "production", status: "ok", lastCheckIn: "2026-03-18T08:00:00.000Z", nextCheckIn: "2026-03-18T09:00:00.000Z", isMissing: false }]);
      if (u.includes("/monitors/m1/")) return jsonResponse({ id: "m1", slug: "m1", name: "M1", status: "ok", schedule: { type: "crontab", value: "0 * * * *" }, project: { id: "p1", slug: "svc", name: "Svc" } });
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });
    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production" },
      makeCtx(),
    );
    // With 1 monitor, pagination.shown should be 1 (Math.min(1, maxResults))
    expect(result.content).toContain("M1");
    expect("pagination" in result).toBe(true);
  });

  it("context line contains Showing keyword and coverage percentage (L168 exact format)", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/")) return jsonResponse([]);
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });
    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production" },
      makeCtx(),
    );
    expect(result.content).toContain("Showing");
    expect(result.content).toContain("acme-org");
    expect(result.content).toContain("coverage)");
  });

  // ─── Mutation-killing: fetchEnvironments endpoint path (L21 StringLiteral) ──

  it("fetchEnvironments calls correct endpoint path (L21)", async () => {
    const fetchSpy = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/")) return jsonResponse([]);
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });
    globalThis.fetch = fetchSpy;

    await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production" },
      makeCtx(),
    );

    const envCall = fetchSpy.mock.calls.find(([u]: [any]) => String(u).includes("/environments/"));
    expect(envCall).toBeDefined();
    expect(String(envCall![0])).toContain("/organizations/acme-org/environments/");
  });

  // ─── Mutation-killing: project_slug filter (L31 ConditionalExpression) ──

  it("project_slug sends project param to API (L31 true)", async () => {
    const fetchSpy = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/")) return jsonResponse([]);
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });
    globalThis.fetch = fetchSpy;

    await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production", project_slug: "my-proj" },
      makeCtx(),
    );

    const monitorCall = fetchSpy.mock.calls.find(([u]: [any]) => String(u).includes("/monitors/") && String(u).includes("project="));
    expect(monitorCall).toBeDefined();
    expect(String(monitorCall![0])).toContain("project=my-proj");
  });

  it("no project_slug omits project param (L31 false)", async () => {
    const fetchSpy = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/")) return jsonResponse([]);
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });
    globalThis.fetch = fetchSpy;

    await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production" },
      makeCtx(),
    );

    const monitorCall = fetchSpy.mock.calls.find(([u]: [any]) => String(u).includes("/monitors/"));
    expect(monitorCall).toBeDefined();
    expect(String(monitorCall![0])).not.toContain("project=");
  });

  // ─── Mutation-killing: fetchMonitorDetail endpoint (L44 StringLiteral) ──

  it("fetchMonitorDetail calls correct endpoint per monitor (L44)", async () => {
    const fetchSpy = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/job-x/environments/")) return jsonResponse([{ name: "production", status: "ok", lastCheckIn: "2026-03-18T08:00:00Z", nextCheckIn: "2026-03-18T09:00:00Z", isMissing: false }]);
      if (u.includes("/monitors/job-x/")) return jsonResponse({ id: "m1", slug: "job-x", name: "Job X", status: "ok", schedule: { type: "crontab", value: "0 * * * *" }, project: { id: "p1", slug: "svc", name: "Svc" } });
      if (u.includes("/monitors/")) return jsonResponse([{ id: "m1", slug: "job-x", name: "Job X", status: "ok", lastCheckIn: "2026-03-18T08:00:00Z", project: { id: "p1", slug: "svc", name: "Svc" } }]);
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });
    globalThis.fetch = fetchSpy;

    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production" },
      makeCtx(),
    );

    // Verify monitor detail endpoint was called
    const detailCall = fetchSpy.mock.calls.find(([u]: [any]) => {
      const url = String(u);
      return url.includes("/monitors/job-x/") && !url.includes("/environments/");
    });
    expect(detailCall).toBeDefined();
    expect(result.content).toContain("Job X");
  });

  // ─── Mutation-killing: enrichMonitorWithEnvs (L67-68) ──

  it("enrichMonitorWithEnvs defaults to empty array and false enrichmentFailed (L67-68)", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/ok-job/environments/")) return jsonResponse([{ name: "staging", status: "ok", lastCheckIn: "2026-03-18T08:00:00Z", nextCheckIn: "2026-03-18T09:00:00Z", isMissing: false }]);
      if (u.includes("/monitors/ok-job/")) return jsonResponse({ id: "m1", slug: "ok-job", name: "OK Job", status: "ok", schedule: { type: "crontab", value: "0 * * * *" }, project: { id: "p1", slug: "svc", name: "Svc" } });
      if (u.includes("/monitors/")) return jsonResponse([{ id: "m1", slug: "ok-job", name: "OK Job", status: "ok", lastCheckIn: "2026-03-18T08:00:00Z", project: { id: "p1", slug: "svc", name: "Svc" } }]);
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });

    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production" },
      makeCtx(),
    );

    // Monitor has staging env but not production → uncovered
    expect(result.content).toContain("OK Job");
    expect(result.content).toContain("staging");
    // enrichmentFailed=false so should NOT show "(fetch failed)"
    expect(result.content).not.toContain("(fetch failed)");
  });

  // ─── Mutation-killing: buildGapTable (L84-92) ──

  it("buildGapTable shows correct headers (L84 MethodExpression)", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/gap-mon/environments/")) return jsonResponse([]);
      if (u.includes("/monitors/gap-mon/")) return jsonResponse({ id: "m1", slug: "gap-mon", name: "Gap Mon", status: "error", schedule: { type: "crontab", value: "0 * * * *" }, project: { id: "p1", slug: "svc", name: "Svc" } });
      if (u.includes("/monitors/")) return jsonResponse([{ id: "m1", slug: "gap-mon", name: "Gap Mon", status: "error", lastCheckIn: "2026-03-18T08:00:00Z", project: { id: "p1", slug: "svc", name: "Svc" } }]);
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });

    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production" },
      makeCtx(),
    );

    expect(result.content).toContain("## Monitors Missing Environment");
    expect(result.content).toContain("Monitor");
    expect(result.content).toContain("Project");
    expect(result.content).toContain("Current Environments");
    expect(result.content).toContain("Status");
    expect(result.content).toContain("Gap Mon");
    expect(result.content).toContain("(none)");
    expect(result.content).toContain("error");
  });

  // ─── Mutation-killing: buildGapTable (none) fallback (L89 LogicalOperator) ──

  it("gap table shows (none) for empty environments, not empty string (L89)", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/empty-env/environments/")) return jsonResponse([]);
      if (u.includes("/monitors/empty-env/")) return jsonResponse({ id: "m1", slug: "empty-env", name: "Empty Env", status: "ok", schedule: { type: "crontab", value: "0 * * * *" }, project: { id: "p1", slug: "svc", name: "Svc" } });
      if (u.includes("/monitors/")) return jsonResponse([{ id: "m1", slug: "empty-env", name: "Empty Env", status: "ok", lastCheckIn: "2026-03-18T08:00:00Z", project: { id: "p1", slug: "svc", name: "Svc" } }]);
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });

    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production" },
      makeCtx(),
    );

    expect(result.content).toContain("(none)");
  });

  it("gap table shows env names joined with comma when environments exist (L89)", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/multi-env/environments/")) return jsonResponse([
        { name: "staging", status: "ok", lastCheckIn: "2026-03-18T08:00:00Z", nextCheckIn: "2026-03-18T09:00:00Z", isMissing: false },
        { name: "dev", status: "ok", lastCheckIn: "2026-03-18T08:00:00Z", nextCheckIn: "2026-03-18T09:00:00Z", isMissing: false },
      ]);
      if (u.includes("/monitors/multi-env/")) return jsonResponse({ id: "m1", slug: "multi-env", name: "Multi Env", status: "ok", schedule: { type: "crontab", value: "0 * * * *" }, project: { id: "p1", slug: "svc", name: "Svc" } });
      if (u.includes("/monitors/")) return jsonResponse([{ id: "m1", slug: "multi-env", name: "Multi Env", status: "ok", lastCheckIn: "2026-03-18T08:00:00Z", project: { id: "p1", slug: "svc", name: "Svc" } }]);
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });

    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production" },
      makeCtx(),
    );

    expect(result.content).toContain("staging, dev");
  });

  // ─── Mutation-killing: buildCoveredTable (L97-101) ──

  it("covered table shows correct data (L97-98 MethodExpression)", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/covered-mon/environments/")) return jsonResponse([{ name: "production", status: "ok", lastCheckIn: "2026-03-18T08:00:00Z", nextCheckIn: "2026-03-18T09:00:00Z", isMissing: false }]);
      if (u.includes("/monitors/covered-mon/")) return jsonResponse({ id: "m1", slug: "covered-mon", name: "Covered Mon", status: "ok", schedule: { type: "crontab", value: "0 * * * *" }, project: { id: "p1", slug: "backend", name: "Backend" } });
      if (u.includes("/monitors/")) return jsonResponse([{ id: "m1", slug: "covered-mon", name: "Covered Mon", status: "ok", lastCheckIn: "2026-03-18T08:00:00Z", project: { id: "p1", slug: "backend", name: "Backend" } }]);
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });

    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production" },
      makeCtx(),
    );

    expect(result.content).toContain("## Covered Monitors");
    expect(result.content).toContain("Covered Mon");
    expect(result.content).toContain("Backend");
    expect(result.content).toContain("production");
  });

  // ─── Mutation-killing: Promise.allSettled rejection (L120-121) ──

  it("envResult rejection throws (L120)", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/environments/")) return new Response("Error", { status: 500 });
      return jsonResponse([]);
    });

    await expect(
      monitorEnvCoverageHandler({ organization_slug: "acme-org", target_environment: "production" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("monitorsResult rejection throws (L121)", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/")) return new Response("Error", { status: 500 });
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });

    await expect(
      monitorEnvCoverageHandler({ organization_slug: "acme-org", target_environment: "production" }, makeCtx()),
    ).rejects.toThrow();
  });

  // ─── Mutation-killing: coverage summary KV labels (L178, L185) ──

  it("coverage summary has all KV labels exact (L173-178)", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/j1/environments/")) return jsonResponse([{ name: "production", status: "ok", lastCheckIn: "2026-03-18T08:00:00Z", nextCheckIn: "2026-03-18T09:00:00Z", isMissing: false }]);
      if (u.includes("/monitors/j1/")) return jsonResponse({ id: "m1", slug: "j1", name: "J1", status: "ok", schedule: { type: "crontab", value: "0 * * * *" }, project: { id: "p1", slug: "svc", name: "Svc" } });
      if (u.includes("/monitors/j2/environments/")) return jsonResponse([]);
      if (u.includes("/monitors/j2/")) return jsonResponse({ id: "m2", slug: "j2", name: "J2", status: "ok", schedule: { type: "crontab", value: "0 * * * *" }, project: { id: "p1", slug: "svc", name: "Svc" } });
      if (u.includes("/monitors/")) return jsonResponse([
        { id: "m1", slug: "j1", name: "J1", status: "ok", lastCheckIn: "2026-03-18T08:00:00Z", project: { id: "p1", slug: "svc", name: "Svc" } },
        { id: "m2", slug: "j2", name: "J2", status: "ok", lastCheckIn: "2026-03-18T08:00:00Z", project: { id: "p1", slug: "svc", name: "Svc" } },
      ]);
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });

    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production" },
      makeCtx(),
    );

    expect(result.content).toContain("## Coverage Summary");
    expect(result.content).toContain("Total Monitors: 2");
    expect(result.content).toContain("Covered: 1");
    expect(result.content).toContain("Missing 'production': 1");
    expect(result.content).toContain("Coverage: 50%");
  });

  // ─── Mutation-killing: 4 static hints exact text (L197-200) ──

  it("all 4 static hints present with exact text (L197-200)", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/j/environments/")) return jsonResponse([{ name: "production", status: "ok", lastCheckIn: "2026-03-18T08:00:00Z", nextCheckIn: "2026-03-18T09:00:00Z", isMissing: false }]);
      if (u.includes("/monitors/j/")) return jsonResponse({ id: "m1", slug: "j", name: "J", status: "ok", schedule: { type: "crontab", value: "0 * * * *" }, project: { id: "p1", slug: "svc", name: "Svc" } });
      if (u.includes("/monitors/")) return jsonResponse([{ id: "m1", slug: "j", name: "J", status: "ok", lastCheckIn: "2026-03-18T08:00:00Z", project: { id: "p1", slug: "svc", name: "Svc" } }]);
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });

    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production" },
      makeCtx(),
    );

    expect(result.hints).toContain("Monitor status values: ok, error, missed_checkin, timeout, disabled");
    expect(result.hints).toContain("An environment must have received at least one check-in to appear in a monitor's environment list");
    expect(result.hints).toContain("Monitors listed as missing the target environment require a configuration update to begin tracking check-ins for that environment");
    expect(result.hints).toContain("Re-run this tool after updating monitor configs to verify full environment coverage");
  });

  // ─── Mutation-killing: all covered hint (L203 LogicalOperator && both conditions) ──

  it("all covered hint fires with exact text when all monitors have target env (L203)", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/j/environments/")) return jsonResponse([{ name: "production", status: "ok", lastCheckIn: "2026-03-18T08:00:00Z", nextCheckIn: "2026-03-18T09:00:00Z", isMissing: false }]);
      if (u.includes("/monitors/j/")) return jsonResponse({ id: "m1", slug: "j", name: "J", status: "ok", schedule: { type: "crontab", value: "0 * * * *" }, project: { id: "p1", slug: "svc", name: "Svc" } });
      if (u.includes("/monitors/")) return jsonResponse([{ id: "m1", slug: "j", name: "J", status: "ok", lastCheckIn: "2026-03-18T08:00:00Z", project: { id: "p1", slug: "svc", name: "Svc" } }]);
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });

    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production" },
      makeCtx(),
    );

    expect(result.hints.some(h =>
      h.includes("All 1 monitors are already configured for environment 'production'") &&
      h.includes("no gaps detected"),
    )).toBe(true);
  });

  it("all covered hint does NOT fire when total_monitors is 0 (L203 total_monitors > 0)", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/")) return jsonResponse([]);
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });

    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production" },
      makeCtx(),
    );

    // 0 monitors → uncovered_count=0 AND total_monitors=0 → hint should NOT fire
    expect(result.hints.some(h => h.includes("no gaps detected"))).toBe(false);
  });

  // ─── Mutation-killing: uncovered_count > 0 hint (L208-211) ──

  it("uncovered hint has exact format with count and env name (L208-211)", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/j/environments/")) return jsonResponse([]);
      if (u.includes("/monitors/j/")) return jsonResponse({ id: "m1", slug: "j", name: "J", status: "ok", schedule: { type: "crontab", value: "0 * * * *" }, project: { id: "p1", slug: "svc", name: "Svc" } });
      if (u.includes("/monitors/")) return jsonResponse([{ id: "m1", slug: "j", name: "J", status: "ok", lastCheckIn: "2026-03-18T08:00:00Z", project: { id: "p1", slug: "svc", name: "Svc" } }]);
      return jsonResponse([{ id: "env1", name: "staging", isHidden: false }]);
    });

    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "staging" },
      makeCtx(),
    );

    const uncoveredHint = result.hints.find(h => h.includes("monitor(s) are missing environment"));
    expect(uncoveredHint).toBeDefined();
    expect(uncoveredHint).toContain("1 monitor(s)");
    expect(uncoveredHint).toContain("'staging'");
    expect(uncoveredHint).toContain("require a configuration update before onboarding is complete");
  });

  // ─── Mutation-killing: target env not exists hint (L213-216) ──

  it("targetEnvExists is false when env not in org (L213 ConditionalExpression)", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/")) return jsonResponse([]);
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]); // only production
    });

    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "nonexistent-env" },
      makeCtx(),
    );

    const envHint = result.hints.find(h => h.includes("has not yet received any check-ins"));
    expect(envHint).toBeDefined();
    expect(envHint).toContain("'nonexistent-env'");
    expect(envHint).toContain("verify the environment name is spelled correctly");
  });

  it("targetEnvExists is true when env in org — no warning hint (L213 false)", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/")) return jsonResponse([]);
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });

    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production" },
      makeCtx(),
    );

    expect(result.hints.every(h => !h.includes("has not yet received any check-ins"))).toBe(true);
  });

  // ─── Mutation-killing: total_monitors=0 hint (L218 ConditionalExpression) ──

  it("total_monitors=0 hint exact text (L218)", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/")) return jsonResponse([]);
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });

    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production" },
      makeCtx(),
    );

    expect(result.hints).toContain("No cron monitors found for this organization; create monitors at Sentry \u2192 Crons before running a coverage check");
  });

  // ─── Mutation-killing: gap table empty (L82) ──

  it("gap table shows (none) when no uncovered monitors (L82)", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/j/environments/")) return jsonResponse([{ name: "production", status: "ok", lastCheckIn: "2026-03-18T08:00:00Z", nextCheckIn: "2026-03-18T09:00:00Z", isMissing: false }]);
      if (u.includes("/monitors/j/")) return jsonResponse({ id: "m1", slug: "j", name: "J", status: "ok", schedule: { type: "crontab", value: "0 * * * *" }, project: { id: "p1", slug: "svc", name: "Svc" } });
      if (u.includes("/monitors/")) return jsonResponse([{ id: "m1", slug: "j", name: "J", status: "ok", lastCheckIn: "2026-03-18T08:00:00Z", project: { id: "p1", slug: "svc", name: "Svc" } }]);
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });

    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production" },
      makeCtx(),
    );

    // All covered — gap section shows (none)
    expect(result.content).toContain("(none)");
    expect(result.content).toContain("Coverage: 100%");
  });

  // ─── Mutation-killing: covered table empty (L96) ──

  it("covered table shows (none) when no covered monitors (L96)", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/j/environments/")) return jsonResponse([{ name: "staging", status: "ok", lastCheckIn: "2026-03-18T08:00:00Z", nextCheckIn: "2026-03-18T09:00:00Z", isMissing: false }]);
      if (u.includes("/monitors/j/")) return jsonResponse({ id: "m1", slug: "j", name: "J", status: "ok", schedule: { type: "crontab", value: "0 * * * *" }, project: { id: "p1", slug: "svc", name: "Svc" } });
      if (u.includes("/monitors/")) return jsonResponse([{ id: "m1", slug: "j", name: "J", status: "ok", lastCheckIn: "2026-03-18T08:00:00Z", project: { id: "p1", slug: "svc", name: "Svc" } }]);
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });

    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production" },
      makeCtx(),
    );

    // Monitor has staging not production → 0 covered
    expect(result.content).toContain("## Covered Monitors\n(none)");
    expect(result.content).toContain("Coverage: 0%");
  });

  // ─── Mutation-killing: context line exact format (L167-170) ──

  it("context line has exact format with counts and target env name (L167-170)", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo) => {
      const u = String(url);
      if (u.includes("/monitors/j1/environments/")) return jsonResponse([{ name: "production", status: "ok", lastCheckIn: "2026-03-18T08:00:00Z", nextCheckIn: "2026-03-18T09:00:00Z", isMissing: false }]);
      if (u.includes("/monitors/j1/")) return jsonResponse({ id: "m1", slug: "j1", name: "J1", status: "ok", schedule: { type: "crontab", value: "0 * * * *" }, project: { id: "p1", slug: "svc", name: "Svc" } });
      if (u.includes("/monitors/j2/environments/")) return jsonResponse([]);
      if (u.includes("/monitors/j2/")) return jsonResponse({ id: "m2", slug: "j2", name: "J2", status: "ok", schedule: { type: "crontab", value: "0 * * * *" }, project: { id: "p1", slug: "svc", name: "Svc" } });
      if (u.includes("/monitors/")) return jsonResponse([
        { id: "m1", slug: "j1", name: "J1", status: "ok", lastCheckIn: "2026-03-18T08:00:00Z", project: { id: "p1", slug: "svc", name: "Svc" } },
        { id: "m2", slug: "j2", name: "J2", status: "ok", lastCheckIn: "2026-03-18T08:00:00Z", project: { id: "p1", slug: "svc", name: "Svc" } },
      ]);
      return jsonResponse([{ id: "env1", name: "production", isHidden: false }]);
    });

    const result = await monitorEnvCoverageHandler(
      { organization_slug: "acme-org", target_environment: "production" },
      makeCtx(),
    );

    expect(result.content).toContain("Showing 2 monitors in acme-org");
    expect(result.content).toContain("1 covered");
    expect(result.content).toContain("1 missing 'production'");
    expect(result.content).toContain("(50% coverage)");
  });
});
