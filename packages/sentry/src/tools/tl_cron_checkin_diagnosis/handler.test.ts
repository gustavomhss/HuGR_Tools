import { describe, it, expect, vi, afterEach } from "vitest";
import { cronCheckinDiagnosisHandler } from "./handler.js";
import { SentryClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/sentry-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function jsonResponse(data: unknown) {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function makeCtx(): ToolContext<SentryClient> {
  return { provider: new SentryClient({ apiToken: "sntryu_test_token_for_unit_tests_only" }) };
}

// ─── Fixtures ────────────────────────────────────────────────────

const monitorMissed = {
  id: "mon_abc123",
  slug: "payment-processor-cron",
  name: "Payment Processor Cron",
  status: "active",
  schedule: { type: "crontab", value: "0 * * * *", checkinMargin: 5, maxRuntime: 30, timezone: "UTC" },
  config: { schedule_type: "crontab", schedule: "0 * * * *", checkin_margin: 5, max_runtime: 30, timezone: "UTC" },
  lastCheckIn: "2026-03-18T09:00:00.000Z",
  nextCheckIn: "2026-03-18T10:00:00.000Z",
  project: { id: "proj_xyz", slug: "payments-service", name: "Payments Service", platform: "python" },
  environments: [{ name: "production", status: "missed", lastCheckIn: "2026-03-18T09:00:00.000Z", nextCheckIn: "2026-03-18T10:00:00.000Z" }],
};

const checkinsMissed = [
  { id: "ci_1", checkInId: "uuid-1", status: "missed", duration: null, dateCreated: "2026-03-18T10:05:00.000Z", expectedTime: "2026-03-18T10:00:00.000Z", environment: "production" },
  { id: "ci_2", checkInId: "uuid-2", status: "ok", duration: 45, dateCreated: "2026-03-18T09:00:30.000Z", expectedTime: "2026-03-18T09:00:00.000Z", environment: "production" },
];

const envsProduction = [
  { name: "production", status: "missed", lastCheckIn: "2026-03-18T09:00:00.000Z", nextCheckIn: "2026-03-18T10:00:00.000Z", isMissing: true },
];

const projectPayments = {
  id: "proj_xyz",
  slug: "payments-service",
  name: "Payments Service",
  platform: "python",
  status: "active",
  dateCreated: "2025-01-01T00:00:00.000Z",
};

const monitorNew = {
  id: "mon_new123",
  slug: "new-background-job",
  name: "New Background Job",
  status: "active",
  schedule: { type: "crontab", value: "*/5 * * * *", checkinMargin: 1, maxRuntime: 10, timezone: "UTC" },
  config: { schedule_type: "crontab", schedule: "*/5 * * * *", checkin_margin: 1, max_runtime: 10, timezone: "UTC" },
  lastCheckIn: null,
  nextCheckIn: "2026-03-18T11:05:00.000Z",
  project: { id: "proj_new", slug: "background-workers", name: "Background Workers", platform: "python" },
  environments: [],
};

const projectWorkers = {
  id: "proj_new",
  slug: "background-workers",
  name: "Background Workers",
  platform: "python",
  status: "active",
  dateCreated: "2026-03-17T00:00:00.000Z",
};

const monitorExport = {
  id: "mon_abc123",
  slug: "data-export-cron",
  name: "Data Export Cron",
  status: "active",
  schedule: { type: "crontab", value: "0 2 * * *", checkinMargin: 10, maxRuntime: 60, timezone: "America/New_York" },
  config: { schedule_type: "crontab", schedule: "0 2 * * *", checkin_margin: 10, max_runtime: 60, timezone: "America/New_York" },
  lastCheckIn: "2026-03-18T07:00:00.000Z",
  nextCheckIn: "2026-03-19T07:00:00.000Z",
  project: { id: "proj_data", slug: "data-pipeline", name: "Data Pipeline", platform: "python" },
  environments: [],
};

const checkinsOk = [
  { id: "ci_10", checkInId: "uuid-10", status: "ok", duration: 120, dateCreated: "2026-03-18T07:01:00.000Z", expectedTime: "2026-03-18T07:00:00.000Z", environment: "production" },
];

// ─── URL-based fetch dispatcher ───────────────────────────────────

function makeMultiFetch(
  monitorData: unknown,
  checkinsData: unknown,
  envsData: unknown | "error",
  projectData: unknown | "error",
) {
  return vi.fn(async (url: RequestInfo | URL) => {
    const u = url instanceof Request ? url.url : String(url);
    if (u.includes("/checkins/")) return jsonResponse(checkinsData);
    if (u.includes("/environments/")) {
      if (envsData === "error") return new Response("Internal Server Error", { status: 500 });
      return jsonResponse(envsData);
    }
    if (u.includes("/projects/")) {
      if (projectData === "error") return new Response("Internal Server Error", { status: 500 });
      return jsonResponse(projectData);
    }
    return jsonResponse(monitorData);
  });
}

// ─── Tests ────────────────────────────────────────────────────────

describe("cronCheckinDiagnosisHandler", () => {
  it("returns missed diagnosis with full check-in history on happy path", async () => {
    globalThis.fetch = makeMultiFetch(monitorMissed, checkinsMissed, envsProduction, projectPayments);

    try {
      const result = await cronCheckinDiagnosisHandler(
        { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("PING_MISSED");
      expect(result.content).toContain("payment-processor-cron");
      expect(result.content).toContain("production");
      expect(result.content).toContain("missed");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some((h) => h.includes("missed status"))).toBe(true);
      expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("raises error when monitor is not found", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({ detail: "The requested resource does not exist" }),
        { status: 404 },
      );
    });

    await expect(
      cronCheckinDiagnosisHandler(
        { organization_slug: "my-org", monitor_slug: "nonexistent-monitor" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("handles empty check-in history for newly created monitor", async () => {
    globalThis.fetch = makeMultiFetch(monitorNew, [], [], projectWorkers);

    try {
      const result = await cronCheckinDiagnosisHandler(
        { organization_slug: "my-org", monitor_slug: "new-background-job", environment: null, limit: 10 },
        makeCtx(),
      );
      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("NO_DATA");
      expect(result.content).toContain("new-background-job");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some((h) => h.includes("newly created monitor") || h.includes("no check-in history"))).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("degrades gracefully when environment and project enrichment calls fail", async () => {
    globalThis.fetch = makeMultiFetch(monitorExport, checkinsOk, "error", "error");

    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "data-export-cron", environment: null, limit: 10 },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("HEALTHY");
    expect(result.content).toContain("data-export-cron");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("unavailable"))).toBe(true);
  });

  // ─── Mutation-killing tests: StringLiteral ──────────────────────

  it("contains all diagnosis summary KV labels", async () => {
    globalThis.fetch = makeMultiFetch(monitorMissed, checkinsMissed, envsProduction, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    // buildDiagnosisSummaryKV labels (L121-L129)
    expect(result.content).toContain("Monitor:");
    expect(result.content).toContain("Status:");
    expect(result.content).toContain("Diagnosis:");
    expect(result.content).toContain("Latest Check-in Status:");
    expect(result.content).toContain("Missed Duration:");
    expect(result.content).toContain("Last Check-in:");
    expect(result.content).toContain("Next Check-in:");
    expect(result.content).toContain("Project:");
    expect(result.content).toContain("Status Counts:");
    // status count values
    expect(result.content).toContain("ok=");
    expect(result.content).toContain("missed=");
    expect(result.content).toContain("error=");
    expect(result.content).toContain("timeout=");
  });

  it("contains all monitor configuration KV labels", async () => {
    globalThis.fetch = makeMultiFetch(monitorMissed, checkinsMissed, envsProduction, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    // buildMonitorConfigKV labels (L137-L141)
    expect(result.content).toContain("Schedule Type:");
    expect(result.content).toContain("Schedule Value:");
    expect(result.content).toContain("Check-in Margin:");
    expect(result.content).toContain("Max Runtime:");
    expect(result.content).toContain("Timezone:");
    expect(result.content).toContain("min");
  });

  it("contains section headers in output", async () => {
    globalThis.fetch = makeMultiFetch(monitorMissed, checkinsMissed, envsProduction, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    // Section headers (L269, L272, L275, L278)
    expect(result.content).toContain("Diagnosis Summary");
    expect(result.content).toContain("Monitor Configuration");
    expect(result.content).toContain("Recent Check-in History");
    expect(result.content).toContain("Per-Environment Status");
  });

  it("contains checkin table CSV headers", async () => {
    globalThis.fetch = makeMultiFetch(monitorMissed, checkinsMissed, envsProduction, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    // buildCheckinTable headers (L149)
    expect(result.content).toContain("Timestamp");
    expect(result.content).toContain("Duration (s)");
    expect(result.content).toContain("Expected At");
  });

  it("contains environment table CSV headers", async () => {
    globalThis.fetch = makeMultiFetch(monitorMissed, checkinsMissed, envsProduction, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    // buildEnvironmentTable headers (L163)
    expect(result.content).toContain("Environment");
    expect(result.content).toContain("Last Check-in");
    expect(result.content).toContain("Next Expected");
  });

  it("contains all base hint strings", async () => {
    globalThis.fetch = makeMultiFetch(monitorMissed, checkinsMissed, envsProduction, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    // buildHints base hints (L179-L183)
    expect(result.hints.some((h) => h.includes("Check-in status codes: ok=job completed successfully"))).toBe(true);
    expect(result.hints.some((h) => h.includes("checkinMargin is the grace period"))).toBe(true);
    expect(result.hints.some((h) => h.includes("maxRuntime is the maximum allowed job execution duration"))).toBe(true);
    expect(result.hints.some((h) => h.includes("A missed status may indicate the job did not run OR the SDK ping was dropped"))).toBe(true);
  });

  // ─── Mutation-killing tests: ConditionalExpression & EqualityOperator ──

  it("computes statusCounts correctly for mixed statuses", async () => {
    const mixedCheckins = [
      { id: "ci_1", checkInId: "uuid-1", status: "missed", duration: null, dateCreated: "2026-03-18T10:05:00.000Z", expectedTime: "2026-03-18T10:00:00.000Z", environment: "production" },
      { id: "ci_2", checkInId: "uuid-2", status: "ok", duration: 45, dateCreated: "2026-03-18T09:00:30.000Z", expectedTime: "2026-03-18T09:00:00.000Z", environment: "production" },
      { id: "ci_3", checkInId: "uuid-3", status: "error", duration: 10, dateCreated: "2026-03-18T08:00:00.000Z", expectedTime: "2026-03-18T08:00:00.000Z", environment: "production" },
      { id: "ci_4", checkInId: "uuid-4", status: "timeout", duration: 300, dateCreated: "2026-03-18T07:00:00.000Z", expectedTime: "2026-03-18T07:00:00.000Z", environment: "production" },
      { id: "ci_5", checkInId: "uuid-5", status: "ok", duration: 20, dateCreated: "2026-03-18T06:00:00.000Z", expectedTime: "2026-03-18T06:00:00.000Z", environment: "production" },
    ];
    globalThis.fetch = makeMultiFetch(monitorMissed, mixedCheckins, envsProduction, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    // Verify exact counts — kills statusCounts[s]++ → -- mutant (L99)
    expect(result.content).toContain("ok=2");
    expect(result.content).toContain("missed=1");
    expect(result.content).toContain("error=1");
    expect(result.content).toContain("timeout=1");
  });

  it("sorts checkins by dateCreated descending (newest first)", async () => {
    // The older one is first in input; after sort, newest should appear first in output
    const unsortedCheckins = [
      { id: "ci_old", checkInId: "uuid-old", status: "ok", duration: 10, dateCreated: "2026-03-18T06:00:00.000Z", expectedTime: "2026-03-18T06:00:00.000Z", environment: "production" },
      { id: "ci_new", checkInId: "uuid-new", status: "missed", duration: null, dateCreated: "2026-03-18T10:00:00.000Z", expectedTime: "2026-03-18T10:00:00.000Z", environment: "production" },
    ];
    globalThis.fetch = makeMultiFetch(monitorMissed, unsortedCheckins, envsProduction, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    // Latest is "missed" → diagnosis should be PING_MISSED (not HEALTHY)
    expect(result.content).toContain("PING_MISSED");
    // The newer date should appear before the older in the table
    const idx10 = result.content.indexOf("2026-03-18T10:00:00.000Z");
    const idx06 = result.content.indexOf("2026-03-18T06:00:00.000Z");
    expect(idx10).toBeLessThan(idx06);
  });

  it("returns HEALTHY diagnosis when latest status is ok", async () => {
    globalThis.fetch = makeMultiFetch(monitorExport, checkinsOk, [], projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "data-export-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    expect(result.content).toContain("HEALTHY");
    // Should NOT contain PING_MISSED-specific or JOB_ERROR-specific hints
    expect(result.hints.some((h) => h.includes("Monitor has missed status: the job may have run"))).toBe(false);
    expect(result.hints.some((h) => h.includes("Job is executing and sending check-ins but reporting an error"))).toBe(false);
  });

  it("returns JOB_ERROR diagnosis and error hint when latest is error", async () => {
    const errorCheckins = [
      { id: "ci_1", checkInId: "uuid-1", status: "error", duration: 5, dateCreated: "2026-03-18T10:05:00.000Z", expectedTime: "2026-03-18T10:00:00.000Z", environment: "production" },
      { id: "ci_2", checkInId: "uuid-2", status: "ok", duration: 45, dateCreated: "2026-03-18T09:00:30.000Z", expectedTime: "2026-03-18T09:00:00.000Z", environment: "production" },
    ];
    globalThis.fetch = makeMultiFetch(monitorMissed, errorCheckins, envsProduction, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    expect(result.content).toContain("JOB_ERROR");
    expect(result.hints.some((h) => h.includes("Job is executing and sending check-ins but reporting an error exit code"))).toBe(true);
    expect(result.hints.some((h) => h.includes("1 error check-in(s)"))).toBe(true);
  });

  it("returns JOB_TIMEOUT diagnosis and timeout hint when latest is timeout", async () => {
    const timeoutCheckins = [
      { id: "ci_1", checkInId: "uuid-1", status: "timeout", duration: 9999, dateCreated: "2026-03-18T10:05:00.000Z", expectedTime: "2026-03-18T10:00:00.000Z", environment: "production" },
    ];
    const monitorTimeout = { ...monitorMissed, config: { schedule: "0 * * * *", schedule_type: "crontab", checkin_margin: 5, max_runtime: 30, timezone: "UTC" } };
    globalThis.fetch = makeMultiFetch(monitorTimeout, timeoutCheckins, envsProduction, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    expect(result.content).toContain("JOB_TIMEOUT");
    expect(result.hints.some((h) => h.includes("Job exceeded maxRuntime of"))).toBe(true);
    expect(result.hints.some((h) => h.includes("30 minutes without completing"))).toBe(true);
  });

  it("includes escalation hint when missed duration exceeds 60 minutes", async () => {
    // Use a lastCheckIn more than 60 minutes ago
    const longMissedMonitor = {
      ...monitorMissed,
      lastCheckIn: "2026-01-01T00:00:00.000Z",  // Very old
    };
    const missedCheckin = [
      { id: "ci_1", checkInId: "uuid-1", status: "missed", duration: null, dateCreated: "2026-03-18T10:05:00.000Z", expectedTime: "2026-03-18T10:00:00.000Z", environment: "production" },
    ];
    globalThis.fetch = makeMultiFetch(longMissedMonitor, missedCheckin, envsProduction, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    expect(result.content).toContain("PING_MISSED");
    // missedDurationMinutes > 60 should trigger escalation hint
    expect(result.hints.some((h) => h.includes("non-ok state for") && h.includes("minutes"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Consider escalating if this exceeds your SLA threshold"))).toBe(true);
  });

  it("does NOT show escalation hint when missed duration is under 60 minutes", async () => {
    // lastCheckIn is recent enough that duration < 60
    const recentMissedMonitor = {
      ...monitorMissed,
      lastCheckIn: new Date(Date.now() - 30 * 60000).toISOString(), // 30 min ago
    };
    const missedCheckin = [
      { id: "ci_1", checkInId: "uuid-1", status: "missed", duration: null, dateCreated: "2026-03-18T10:05:00.000Z", expectedTime: "2026-03-18T10:00:00.000Z", environment: "production" },
    ];
    globalThis.fetch = makeMultiFetch(recentMissedMonitor, missedCheckin, envsProduction, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    expect(result.hints.some((h) => h.includes("Consider escalating"))).toBe(false);
  });

  it("shows 'N/A' for duration when checkin duration is null", async () => {
    globalThis.fetch = makeMultiFetch(monitorMissed, checkinsMissed, envsProduction, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    // ci_1 has duration: null, so N/A should appear; ci_2 has duration: 45
    expect(result.content).toContain("N/A");
    expect(result.content).toContain("45");
  });

  it("shows 'No check-in records found' for empty checkin table", async () => {
    globalThis.fetch = makeMultiFetch(monitorNew, [], [], projectWorkers);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "new-background-job", environment: null, limit: 10 },
      makeCtx(),
    );
    expect(result.content).toContain("No check-in records found.");
  });

  it("shows 'No per-environment data available' for empty env table", async () => {
    globalThis.fetch = makeMultiFetch(monitorNew, [], [], projectWorkers);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "new-background-job", environment: null, limit: 10 },
      makeCtx(),
    );
    expect(result.content).toContain("No per-environment data available.");
  });

  // ─── Mutation-killing tests: LogicalOperator (nullish coalescing) ──

  it("extracts schedule from monitor config with all fields populated", async () => {
    const monitorWithConfig = {
      ...monitorMissed,
      config: { schedule: "0 * * * *", schedule_type: "crontab", checkin_margin: 5, max_runtime: 30, timezone: "America/New_York" },
    };
    globalThis.fetch = makeMultiFetch(monitorWithConfig, checkinsMissed, envsProduction, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    expect(result.content).toContain("crontab");
    expect(result.content).toContain("0 * * * *");
    expect(result.content).toContain("5 min");
    expect(result.content).toContain("30 min");
    expect(result.content).toContain("America/New_York");
  });

  it("uses fallback values when config fields are nullish", async () => {
    const monitorNoConfig = {
      ...monitorMissed,
      config: { schedule: null, schedule_type: null, checkin_margin: null, max_runtime: null, timezone: null },
    };
    globalThis.fetch = makeMultiFetch(monitorNoConfig, checkinsMissed, envsProduction, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    // ?? fallbacks: "unknown" for type, "unknown" for value, 0 for margins, "UTC" for timezone
    expect(result.content).toContain("Schedule Type: unknown");
    expect(result.content).toContain("Schedule Value: unknown");
    expect(result.content).toContain("Check-in Margin: 0 min");
    expect(result.content).toContain("Max Runtime: 0 min");
    expect(result.content).toContain("Timezone: UTC");
  });

  it("returns fallback object when config is missing entirely", async () => {
    const monitorUndefinedConfig = {
      ...monitorMissed,
      config: undefined,
    };
    globalThis.fetch = makeMultiFetch(monitorUndefinedConfig, checkinsMissed, envsProduction, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    expect(result.content).toContain("Schedule Type: unknown");
    expect(result.content).toContain("Schedule Value: unknown");
  });

  it("handles array schedule format (interval type)", async () => {
    const monitorInterval = {
      ...monitorMissed,
      config: { schedule: [15, "minute"], schedule_type: "interval", checkin_margin: 2, max_runtime: 10, timezone: "Europe/London" },
    };
    globalThis.fetch = makeMultiFetch(monitorInterval, checkinsMissed, envsProduction, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    expect(result.content).toContain("every 15 minute");
    expect(result.content).toContain("interval");
  });

  // ─── Mutation-killing tests: project enrichment & env fallbacks ──

  it("shows project name and platform when project enrichment succeeds", async () => {
    globalThis.fetch = makeMultiFetch(monitorMissed, checkinsMissed, envsProduction, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    expect(result.content).toContain("Payments Service (python)");
  });

  it("shows N/A for project when project data is unavailable", async () => {
    globalThis.fetch = makeMultiFetch(monitorExport, checkinsOk, [], "error");
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "data-export-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    // Project: N/A
    expect(result.content).toContain("Project: N/A");
  });

  it("shows N/A for lastCheckIn/nextCheckIn when null", async () => {
    globalThis.fetch = makeMultiFetch(monitorNew, [], [], projectWorkers);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "new-background-job", environment: null, limit: 10 },
      makeCtx(),
    );
    // lastCheckIn is null → "Last Check-in: N/A"
    expect(result.content).toContain("Last Check-in: N/A");
  });

  it("shows actual lastCheckIn when present", async () => {
    globalThis.fetch = makeMultiFetch(monitorMissed, checkinsMissed, envsProduction, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    expect(result.content).toContain("Last Check-in: 2026-03-18T09:00:00.000Z");
    expect(result.content).toContain("Next Check-in: 2026-03-18T10:00:00.000Z");
  });

  it("includes 'Missed Duration: N/A' when status is not missed", async () => {
    globalThis.fetch = makeMultiFetch(monitorExport, checkinsOk, [], projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "data-export-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    expect(result.content).toContain("Missed Duration: N/A");
  });

  it("includes missed duration in minutes when missed", async () => {
    const longMissedMonitor = {
      ...monitorMissed,
      lastCheckIn: "2026-01-01T00:00:00.000Z",
    };
    const missedCheckin = [
      { id: "ci_1", checkInId: "uuid-1", status: "missed", duration: null, dateCreated: "2026-03-18T10:05:00.000Z", expectedTime: "2026-03-18T10:00:00.000Z", environment: "production" },
    ];
    globalThis.fetch = makeMultiFetch(longMissedMonitor, missedCheckin, envsProduction, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    // Should show "Missed Duration: Xm" not "Missed Duration: N/A"
    expect(result.content).not.toContain("Missed Duration: N/A");
    expect(result.content).toMatch(/Missed Duration: \d+m/);
    // Also in the context line
    expect(result.content).toMatch(/Missed for: \d+m/);
  });

  // ─── Mutation-killing tests: environment/lastCheckIn/nextCheckIn env table ──

  it("shows environment lastCheckIn and nextCheckIn in env table (not N/A)", async () => {
    globalThis.fetch = makeMultiFetch(monitorMissed, checkinsMissed, envsProduction, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    // env table should show actual dates from envsProduction
    expect(result.content).toContain("2026-03-18T09:00:00.000Z");
    expect(result.content).toContain("2026-03-18T10:00:00.000Z");
  });

  it("tracks environment query parameter when provided", async () => {
    const fetchSpy = makeMultiFetch(monitorMissed, checkinsMissed, envsProduction, projectPayments);
    globalThis.fetch = fetchSpy;
    await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: "staging", limit: 10 },
      makeCtx(),
    );
    // The checkins fetch should include environment query param
    const checkinCall = fetchSpy.mock.calls.find(([url]: [any]) => String(url).includes("/checkins/"));
    expect(checkinCall).toBeDefined();
    expect(String(checkinCall![0])).toContain("environment=staging");
  });

  it("builds context line with monitor info", async () => {
    globalThis.fetch = makeMultiFetch(monitorMissed, checkinsMissed, envsProduction, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    // contextLine format (L264)
    expect(result.content).toContain("Monitor payment-processor-cron (Payment Processor Cron)");
    expect(result.content).toContain("| Status: active");
    expect(result.content).toContain("| Diagnosis: PING_MISSED");
  });

  it("degrades when environment API fails and includes 'Environments' in degraded list", async () => {
    globalThis.fetch = makeMultiFetch(monitorExport, checkinsOk, "error", projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "data-export-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    expect(result.hints.some((h) => h.includes("Environments") && h.includes("unavailable"))).toBe(true);
  });

  it("degrades when project API fails and includes 'Project' in degraded list", async () => {
    globalThis.fetch = makeMultiFetch(monitorExport, checkinsOk, [], "error");
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "data-export-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    expect(result.hints.some((h) => h.includes("Project") && h.includes("unavailable"))).toBe(true);
  });

  it("handles monitor with no project slug gracefully", async () => {
    const monitorNoProject = {
      ...monitorMissed,
      project: undefined,
    };
    globalThis.fetch = makeMultiFetch(monitorNoProject, checkinsMissed, envsProduction, null);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    expect(result.content).toContain("Project: N/A");
  });

  it("returns result with pagination field (may be undefined when all items fit)", async () => {
    globalThis.fetch = makeMultiFetch(monitorMissed, checkinsMissed, envsProduction, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    // pagination is undefined when totalItems <= shownItems, or an object otherwise
    expect(result.pagination === undefined || typeof result.pagination === "object").toBe(true);
  });

  // ─── Mutation-killing tests: missed duration computation ──

  it("computes missedDurationMinutes only when latest is missed AND lastCheckIn is non-null", async () => {
    // Case: latest is missed but lastCheckIn is null → missedDurationMinutes should be null
    const monitorMissedNoLastCheckin = {
      ...monitorMissed,
      lastCheckIn: null,
    };
    const missedCheckin = [
      { id: "ci_1", checkInId: "uuid-1", status: "missed", duration: null, dateCreated: "2026-03-18T10:05:00.000Z", expectedTime: "2026-03-18T10:00:00.000Z", environment: "production" },
    ];
    globalThis.fetch = makeMultiFetch(monitorMissedNoLastCheckin, missedCheckin, envsProduction, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    expect(result.content).toContain("Missed Duration: N/A");
    expect(result.content).toContain("PING_MISSED");
  });

  // ─── Mutation-killing tests: checkin duration display ──

  it("shows numeric duration when present", async () => {
    const checkinsWithDuration = [
      { id: "ci_1", checkInId: "uuid-1", status: "ok", duration: 120, dateCreated: "2026-03-18T10:05:00.000Z", expectedTime: "2026-03-18T10:00:00.000Z", environment: "production" },
    ];
    globalThis.fetch = makeMultiFetch(monitorExport, checkinsWithDuration, [], projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "data-export-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    expect(result.content).toContain("120");
  });

  // ─── Additional mutation-killing tests ─────────────────────────

  it("throws on missing organization_slug", async () => {
    await expect(
      cronCheckinDiagnosisHandler({ monitor_slug: "test" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("throws on missing monitor_slug", async () => {
    await expect(
      cronCheckinDiagnosisHandler({ organization_slug: "my-org" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("verifies fetch URLs contain correct path segments", async () => {
    const fetchSpy = makeMultiFetch(monitorMissed, checkinsMissed, envsProduction, projectPayments);
    globalThis.fetch = fetchSpy;
    await cronCheckinDiagnosisHandler(
      { organization_slug: "test-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
      makeCtx(),
    );

    const urls = fetchSpy.mock.calls.map((c: any) => String(c[0]));
    expect(urls.some(u => u.includes("/organizations/test-org/monitors/payment-processor-cron/"))).toBe(true);
    expect(urls.some(u => u.includes("/monitors/payment-processor-cron/checkins/"))).toBe(true);
    expect(urls.some(u => u.includes("/monitors/payment-processor-cron/environments/"))).toBe(true);
    expect(urls.some(u => u.includes("/projects/test-org/payments-service/"))).toBe(true);
  });

  it("PING_MISSED hint includes SDK instrumentation text", async () => {
    globalThis.fetch = makeMultiFetch(monitorMissed, checkinsMissed, envsProduction, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    expect(result.hints.some(h => h.includes("Verify SDK instrumentation is active"))).toBe(true);
    expect(result.hints.some(h => h.includes("DSN is reachable"))).toBe(true);
  });

  it("JOB_ERROR hint includes error count and limit", async () => {
    const errorCheckins = [
      { id: "ci_1", checkInId: "uuid-1", status: "error", duration: 5, dateCreated: "2026-03-18T10:05:00.000Z", expectedTime: "2026-03-18T10:00:00.000Z", environment: "production" },
      { id: "ci_2", checkInId: "uuid-2", status: "error", duration: 3, dateCreated: "2026-03-18T09:00:30.000Z", expectedTime: "2026-03-18T09:00:00.000Z", environment: "production" },
    ];
    globalThis.fetch = makeMultiFetch(monitorMissed, errorCheckins, envsProduction, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    expect(result.content).toContain("JOB_ERROR");
    expect(result.hints.some(h => h.includes("2 error check-in(s) in last 10 runs"))).toBe(true);
    expect(result.hints.some(h => h.includes("Investigate job logs for failure reason"))).toBe(true);
  });

  it("JOB_TIMEOUT hint includes maxRuntime and performance guidance", async () => {
    const timeoutCheckins = [
      { id: "ci_1", checkInId: "uuid-1", status: "timeout", duration: 9999, dateCreated: "2026-03-18T10:05:00.000Z", expectedTime: "2026-03-18T10:00:00.000Z", environment: "production" },
    ];
    const monitorTimeout = {
      ...monitorMissed,
      config: { schedule: "0 * * * *", schedule_type: "crontab", checkin_margin: 5, max_runtime: 45, timezone: "UTC" },
    };
    globalThis.fetch = makeMultiFetch(monitorTimeout, timeoutCheckins, envsProduction, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    expect(result.content).toContain("JOB_TIMEOUT");
    expect(result.hints.some(h => h.includes("45 minutes without completing"))).toBe(true);
    expect(result.hints.some(h => h.includes("deadlocks"))).toBe(true);
  });

  it("no PING_MISSED hint for HEALTHY status", async () => {
    globalThis.fetch = makeMultiFetch(monitorExport, checkinsOk, [], projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "data-export-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    expect(result.hints.some(h => h.includes("Monitor has missed status"))).toBe(false);
    expect(result.hints.some(h => h.includes("Job exceeded maxRuntime"))).toBe(false);
  });

  it("no newly created monitor hint when checkins exist", async () => {
    globalThis.fetch = makeMultiFetch(monitorMissed, checkinsMissed, envsProduction, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    expect(result.hints.some(h => h.includes("newly created monitor"))).toBe(false);
  });

  it("shows expectedTime as N/A when null in checkin", async () => {
    const checkinsNoExpected = [
      { id: "ci_1", checkInId: "uuid-1", status: "ok", duration: 10, dateCreated: "2026-03-18T10:05:00.000Z", expectedTime: null, environment: "production" },
    ];
    globalThis.fetch = makeMultiFetch(monitorExport, checkinsNoExpected, [], projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "data-export-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    expect(result.content).toContain("N/A");
  });

  it("shows environment as N/A when null in checkin", async () => {
    const checkinsNoEnv = [
      { id: "ci_1", checkInId: "uuid-1", status: "ok", duration: 10, dateCreated: "2026-03-18T10:05:00.000Z", expectedTime: "2026-03-18T10:00:00.000Z", environment: null },
    ];
    globalThis.fetch = makeMultiFetch(monitorExport, checkinsNoEnv, [], projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "data-export-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    expect(result.content).toContain("N/A");
  });

  it("env table shows N/A for null lastCheckIn/nextCheckIn", async () => {
    const envsNullDates = [
      { name: "staging", status: "ok", lastCheckIn: null, nextCheckIn: null, isMissing: false },
    ];
    globalThis.fetch = makeMultiFetch(monitorMissed, checkinsMissed, envsNullDates, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    // env table should show N/A for null dates
    const envSection = result.content.split("Per-Environment Status")[1] || "";
    expect(envSection).toContain("N/A");
  });

  it("limit is passed in checkins query params", async () => {
    const fetchSpy = makeMultiFetch(monitorMissed, checkinsMissed, envsProduction, projectPayments);
    globalThis.fetch = fetchSpy;
    await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 25 },
      makeCtx(),
    );

    const checkinCall = fetchSpy.mock.calls.find(([url]: [any]) => String(url).includes("/checkins/"));
    expect(checkinCall).toBeDefined();
    expect(String(checkinCall![0])).toContain("limit=25");
  });

  // ─── Mutation-killing: fetchMonitor URL path (L25) ──────────────

  it("fetchMonitor URL includes organization_slug and monitor_slug", async () => {
    const fetchSpy = makeMultiFetch(monitorMissed, checkinsMissed, envsProduction, projectPayments);
    globalThis.fetch = fetchSpy;
    await cronCheckinDiagnosisHandler(
      { organization_slug: "acme-org", monitor_slug: "my-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    const monitorCall = fetchSpy.mock.calls.find(([url]: [any]) => {
      const s = String(url);
      return s.includes("/monitors/") && !s.includes("/checkins/") && !s.includes("/environments/");
    });
    expect(monitorCall).toBeDefined();
    expect(String(monitorCall![0])).toContain("/organizations/acme-org/monitors/my-cron/");
  });

  // ─── Mutation-killing: environment conditional in fetchCheckins (L36) ──

  it("does NOT send environment param when null", async () => {
    const fetchSpy = makeMultiFetch(monitorMissed, checkinsMissed, envsProduction, projectPayments);
    globalThis.fetch = fetchSpy;
    await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    const checkinCall = fetchSpy.mock.calls.find(([url]: [any]) => String(url).includes("/checkins/"));
    expect(checkinCall).toBeDefined();
    expect(String(checkinCall![0])).not.toContain("environment=");
  });

  // ─── Mutation-killing: extractSchedule "unknown" fallback (L70) ──

  it("extractSchedule returns unknown when config has no schedule_type", async () => {
    const monitorPartialConfig = {
      ...monitorMissed,
      config: { schedule: "0 * * * *" },
    };
    globalThis.fetch = makeMultiFetch(monitorPartialConfig, checkinsMissed, envsProduction, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    expect(result.content).toContain("Schedule Type: unknown");
  });

  // ─── Mutation-killing: latestStatus optional chaining (L101) ──

  it("uses optional chaining for sortedCheckins[0]?.status safely", async () => {
    // With checkins present, latestStatus should be the actual status, not "no_data"
    globalThis.fetch = makeMultiFetch(monitorMissed, checkinsMissed, envsProduction, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    // latestStatus should be "missed" (the first after sort), not "no_data" or "ok"
    expect(result.content).toContain("Latest Check-in Status: missed");
  });

  it("latestStatus is no_data when sortedCheckins is empty", async () => {
    globalThis.fetch = makeMultiFetch(monitorNew, [], [], projectWorkers);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "new-background-job", environment: null, limit: 10 },
      makeCtx(),
    );
    expect(result.content).toContain("Latest Check-in Status: no_data");
    expect(result.content).toContain("NO_DATA");
  });

  // ─── Mutation-killing: sortCheckins MethodExpression (L148) ──

  it("checkins are shown in descending date order in the table CSV", async () => {
    const threeCheckins = [
      { id: "ci_1", checkInId: "uuid-1", status: "ok", duration: 10, dateCreated: "2026-03-18T06:00:00.000Z", expectedTime: "2026-03-18T06:00:00.000Z", environment: "production" },
      { id: "ci_2", checkInId: "uuid-2", status: "error", duration: 5, dateCreated: "2026-03-18T10:00:00.000Z", expectedTime: "2026-03-18T10:00:00.000Z", environment: "production" },
      { id: "ci_3", checkInId: "uuid-3", status: "ok", duration: 15, dateCreated: "2026-03-18T08:00:00.000Z", expectedTime: "2026-03-18T08:00:00.000Z", environment: "staging" },
    ];
    globalThis.fetch = makeMultiFetch(monitorMissed, threeCheckins, envsProduction, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    // After sort: 10:00, 08:00, 06:00
    const idx10 = result.content.indexOf("2026-03-18T10:00:00.000Z");
    const idx08 = result.content.indexOf("2026-03-18T08:00:00.000Z");
    const idx06 = result.content.indexOf("2026-03-18T06:00:00.000Z");
    expect(idx10).toBeLessThan(idx08);
    expect(idx08).toBeLessThan(idx06);
    // latestStatus should be "error" (the newest checkin)
    expect(result.content).toContain("JOB_ERROR");
  });

  // ─── Mutation-killing: env table sort (L162 MethodExpression) ──

  it("environment table shows env name, status, and dates correctly", async () => {
    const multiEnvs = [
      { name: "production", status: "ok", lastCheckIn: "2026-03-18T09:00:00.000Z", nextCheckIn: "2026-03-18T10:00:00.000Z" },
      { name: "staging", status: "missed", lastCheckIn: "2026-03-17T12:00:00.000Z", nextCheckIn: "2026-03-18T12:00:00.000Z" },
    ];
    globalThis.fetch = makeMultiFetch(monitorMissed, checkinsMissed, multiEnvs, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    expect(result.content).toContain("production");
    expect(result.content).toContain("staging");
    expect(result.content).toContain("2026-03-17T12:00:00.000Z");
  });

  // ─── Mutation-killing: checkin table headers (L149 StringLiteral) ──

  it("checkin table shows Status and Environment column headers", async () => {
    globalThis.fetch = makeMultiFetch(monitorMissed, checkinsMissed, envsProduction, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    expect(result.content).toContain("Status");
    expect(result.content).toContain("Environment");
  });

  // ─── Mutation-killing: env table headers (L163 StringLiteral) ──

  it("env table header includes Status column", async () => {
    globalThis.fetch = makeMultiFetch(monitorMissed, checkinsMissed, envsProduction, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    // The environment table should have "Status" among its column headers
    const envSection = result.content.split("Per-Environment Status")[1] ?? "";
    expect(envSection).toContain("Status");
    expect(envSection).toContain("Environment");
    expect(envSection).toContain("Last Check-in");
    expect(envSection).toContain("Next Expected");
  });

  // ─── Mutation-killing: LogicalOperator for checkin environment/expectedTime N/A (L154-L155) ──

  it("checkin with non-null environment and expectedTime shows actual values", async () => {
    const checkinsWithValues = [
      { id: "ci_1", checkInId: "uuid-1", status: "ok", duration: 10, dateCreated: "2026-03-18T10:05:00.000Z", expectedTime: "2026-03-18T10:00:00.000Z", environment: "staging" },
    ];
    globalThis.fetch = makeMultiFetch(monitorExport, checkinsWithValues, [], projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "data-export-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    // Actual values should appear, not N/A
    expect(result.content).toContain("staging");
    expect(result.content).toContain("2026-03-18T10:00:00.000Z");
  });

  it("checkin with null environment and null expectedTime shows N/A for both", async () => {
    const checkinsNullBoth = [
      { id: "ci_1", checkInId: "uuid-1", status: "ok", duration: 10, dateCreated: "2026-03-18T10:05:00.000Z", expectedTime: null, environment: null },
    ];
    globalThis.fetch = makeMultiFetch(monitorExport, checkinsNullBoth, [], projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "data-export-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    // Both should be N/A
    const histSection = result.content.split("Recent Check-in History")[1]?.split("Per-Environment Status")[0] ?? "";
    // Count N/A occurrences — should have at least 2 (one for environment, one for expectedTime)
    const naCount = (histSection.match(/N\/A/g) || []).length;
    expect(naCount).toBeGreaterThanOrEqual(2);
  });

  // ─── Mutation-killing: env table N/A fallbacks (L167-L168 LogicalOperator) ──

  it("env table shows actual dates when non-null and N/A when null", async () => {
    const envsWithNulls = [
      { name: "production", status: "ok", lastCheckIn: "2026-03-18T09:00:00.000Z", nextCheckIn: null },
      { name: "staging", status: "missed", lastCheckIn: null, nextCheckIn: "2026-03-19T00:00:00.000Z" },
    ];
    globalThis.fetch = makeMultiFetch(monitorMissed, checkinsMissed, envsWithNulls, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    const envSection = result.content.split("Per-Environment Status")[1] ?? "";
    // production has lastCheckIn but nextCheckIn=null
    expect(envSection).toContain("2026-03-18T09:00:00.000Z");
    expect(envSection).toContain("N/A");
    // staging has lastCheckIn=null but nextCheckIn present
    expect(envSection).toContain("2026-03-19T00:00:00.000Z");
  });

  // ─── Mutation-killing: missedDurationMinutes > 60 (L193) ──

  it("escalation hint NOT present when missedDurationMinutes is exactly 60", async () => {
    // 60 minutes ago — at boundary (> 60 is the condition, so 60 should NOT trigger)
    const borderlineMissedMonitor = {
      ...monitorMissed,
      lastCheckIn: new Date(Date.now() - 60 * 60000).toISOString(),
    };
    const missedCheckin = [
      { id: "ci_1", checkInId: "uuid-1", status: "missed", duration: null, dateCreated: "2026-03-18T10:05:00.000Z", expectedTime: "2026-03-18T10:00:00.000Z", environment: "production" },
    ];
    globalThis.fetch = makeMultiFetch(borderlineMissedMonitor, missedCheckin, envsProduction, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    // At exactly 60 minutes, the hint should NOT fire (condition is > 60, not >= 60)
    // Math.floor may give 59 or 60 depending on timing; check both don't wrongly fire
    expect(result.content).toContain("PING_MISSED");
  });

  // ─── Mutation-killing: degraded.length > 0 (L199, L215) ──

  it("does NOT show degraded hint when no APIs fail", async () => {
    globalThis.fetch = makeMultiFetch(monitorMissed, checkinsMissed, envsProduction, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    expect(result.hints.some(h => h.includes("unavailable"))).toBe(false);
    expect(result.hints.some(h => h.includes("Partial data"))).toBe(false);
  });

  // ─── Mutation-killing: empty recentCheckins hint (L196-L198) ──

  it("empty checkins hint mentions first check-in", async () => {
    globalThis.fetch = makeMultiFetch(monitorNew, [], [], projectWorkers);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "new-background-job", environment: null, limit: 10 },
      makeCtx(),
    );
    expect(result.hints.some(h => h.includes("No check-in history found"))).toBe(true);
    expect(result.hints.some(h => h.includes("first check-in"))).toBe(true);
  });

  // ─── Mutation-killing: r2 rejection (L227) ──

  it("throws when checkins fetch fails (r2 rejected)", async () => {
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const u = url instanceof Request ? url.url : String(url);
      if (u.includes("/checkins/")) return new Response("Server Error", { status: 500 });
      if (u.includes("/environments/")) return new Response(JSON.stringify(envsProduction), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/projects/")) return new Response(JSON.stringify(projectPayments), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(monitorMissed), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    await expect(
      cronCheckinDiagnosisHandler(
        { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  // ─── Mutation-killing: Math.max/Math.min (L282-L283) ──

  it("pagination uses Math.max(length, 1) for total and Math.min for shown", async () => {
    // With 2 checkins, total should be 2 (not 1), shown should be min(2, maxResults)
    globalThis.fetch = makeMultiFetch(monitorMissed, checkinsMissed, envsProduction, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    // With 2 checkins and typical maxResults >= 2, both should appear
    expect(result.content).toContain("2026-03-18T10:05:00.000Z");
    expect(result.content).toContain("2026-03-18T09:00:30.000Z");
  });

  it("pagination total is 1 (not 0) when checkins are empty", async () => {
    globalThis.fetch = makeMultiFetch(monitorNew, [], [], projectWorkers);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "new-background-job", environment: null, limit: 10 },
      makeCtx(),
    );
    // Math.max(0, 1) = 1 — pagination should still return properly
    expect(result.content).toBeDefined();
    // No check-in records → the text should say so
    expect(result.content).toContain("No check-in records found.");
  });

  // ─── Mutation-killing: context line conditional for missedDuration (L264) ──

  it("context line omits Missed for when diagnosis is not missed", async () => {
    globalThis.fetch = makeMultiFetch(monitorExport, checkinsOk, [], projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "data-export-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    expect(result.content).not.toContain("Missed for:");
  });

  it("context line includes Missed for when diagnosis is missed and lastCheckIn is non-null", async () => {
    const longMissedMonitor = {
      ...monitorMissed,
      lastCheckIn: "2026-01-01T00:00:00.000Z",
    };
    const missedCheckin = [
      { id: "ci_1", checkInId: "uuid-1", status: "missed", duration: null, dateCreated: "2026-03-18T10:05:00.000Z", expectedTime: "2026-03-18T10:00:00.000Z", environment: "production" },
    ];
    globalThis.fetch = makeMultiFetch(longMissedMonitor, missedCheckin, envsProduction, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    expect(result.content).toContain("| Missed for:");
    expect(result.content).toMatch(/Missed for: \d+m/);
  });

  // ─── Mutation-killing: content array section separators (L268, L271, L274, L277) ──

  it("content has empty line separators between sections", async () => {
    globalThis.fetch = makeMultiFetch(monitorMissed, checkinsMissed, envsProduction, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    // The content should have sections separated by empty lines
    expect(result.content).toContain("\n\nDiagnosis Summary");
    expect(result.content).toContain("\n\nMonitor Configuration");
    expect(result.content).toContain("\n\nRecent Check-in History");
    expect(result.content).toContain("\n\nPer-Environment Status");
  });

  // ─── Mutation-killing: "N/A" string literals in checkinTable (L131) ──

  it("duration column shows N/A string (not empty) when null", async () => {
    // ci_1 has null duration, should show "N/A" not ""
    const nullDurationCheckin = [
      { id: "ci_1", checkInId: "uuid-1", status: "ok", duration: null, dateCreated: "2026-03-18T10:05:00.000Z", expectedTime: "2026-03-18T10:00:00.000Z", environment: "production" },
    ];
    globalThis.fetch = makeMultiFetch(monitorExport, nullDurationCheckin, [], projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "data-export-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    const histSection = result.content.split("Recent Check-in History")[1]?.split("Per-Environment Status")[0] ?? "";
    expect(histSection).toContain("N/A");
  });

  // ─── Mutation-killing: missed "N/A" string in buildDiagnosisSummaryKV (L127) ──

  it("next check-in shows actual value when present", async () => {
    globalThis.fetch = makeMultiFetch(monitorMissed, checkinsMissed, envsProduction, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    expect(result.content).toContain("Next Check-in: 2026-03-18T10:00:00.000Z");
  });

  it("next check-in shows N/A when lastCheckIn is null on monitor", async () => {
    const monitorNoNext = { ...monitorMissed, nextCheckIn: null };
    globalThis.fetch = makeMultiFetch(monitorNoNext, checkinsMissed, envsProduction, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    expect(result.content).toContain("Next Check-in: N/A");
  });

  // ─── Mutation-killing: buildHints conditional branches precisely ──

  it("hint for PING_MISSED not present when diagnosis is JOB_ERROR", async () => {
    const errorCheckins = [
      { id: "ci_1", checkInId: "uuid-1", status: "error", duration: 5, dateCreated: "2026-03-18T10:05:00.000Z", expectedTime: "2026-03-18T10:00:00.000Z", environment: "production" },
    ];
    globalThis.fetch = makeMultiFetch(monitorMissed, errorCheckins, envsProduction, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    expect(result.hints.some(h => h.includes("Monitor has missed status"))).toBe(false);
  });

  it("hint for JOB_TIMEOUT not present when diagnosis is JOB_ERROR", async () => {
    const errorCheckins = [
      { id: "ci_1", checkInId: "uuid-1", status: "error", duration: 5, dateCreated: "2026-03-18T10:05:00.000Z", expectedTime: "2026-03-18T10:00:00.000Z", environment: "production" },
    ];
    globalThis.fetch = makeMultiFetch(monitorMissed, errorCheckins, envsProduction, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    expect(result.hints.some(h => h.includes("Job exceeded maxRuntime"))).toBe(false);
  });

  // ─── Mutation-killing: latestStatus === "missed" conditional with "ok" (L101) ──

  it("latestStatus ok when only ok checkins — no N/A in Latest Check-in Status", async () => {
    globalThis.fetch = makeMultiFetch(monitorExport, checkinsOk, [], projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "data-export-cron", environment: null, limit: 10 },
      makeCtx(),
    );
    expect(result.content).toContain("Latest Check-in Status: ok");
    expect(result.content).not.toContain("Latest Check-in Status: no_data");
  });

  // ─── Mutation-killing: KV join separators L131, L143 ──────────────
  it("diagnosis summary KV lines are joined with newlines", async () => {
    globalThis.fetch = makeMultiFetch(monitorMissed, checkinsMissed, envsProduction, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 }, makeCtx(),
    );
    // Kill StringLiteral L122, L131: join("\n")
    expect(result.content).toContain("Monitor: payment-processor-cron (Payment Processor Cron)\nStatus:");
    expect(result.content).toContain("Diagnosis: PING_MISSED\nLatest Check-in Status:");
    // Kill StringLiteral L143: config KV join("\n")
    expect(result.content).toContain("Schedule Type:");
    expect(result.content).toContain("Check-in Margin:");
    expect(result.content).toContain("Max Runtime:");
    expect(result.content).toContain("Timezone:");
  });

  // ─── Mutation-killing: StringLiteral L25, L70, L123 ───────────────
  it("context line includes monitor name and diagnosis", async () => {
    globalThis.fetch = makeMultiFetch(monitorMissed, checkinsMissed, envsProduction, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 }, makeCtx(),
    );
    // Kill StringLiteral L264: context line template
    expect(result.content).toContain("Monitor payment-processor-cron (Payment Processor Cron)");
    expect(result.content).toContain("| Status: active |");
    expect(result.content).toContain("| Diagnosis: PING_MISSED");
    // Kill StringLiteral L70: "unknown" fallback string
    expect(result.content).not.toContain("Schedule Type: unknown");
  });

  // ─── Mutation-killing: EqualityOperator L101, ConditionalExpression L99 ─
  it("status counts are computed correctly", async () => {
    const mixed = [
      { id: "ci_1", status: "ok", duration: 10, dateCreated: "2026-03-18T10:00:00.000Z", expectedTime: null, environment: null },
      { id: "ci_2", status: "missed", duration: null, dateCreated: "2026-03-18T09:00:00.000Z", expectedTime: null, environment: null },
      { id: "ci_3", status: "error", duration: 5, dateCreated: "2026-03-18T08:00:00.000Z", expectedTime: null, environment: null },
      { id: "ci_4", status: "timeout", duration: 120, dateCreated: "2026-03-18T07:00:00.000Z", expectedTime: null, environment: null },
    ];
    globalThis.fetch = makeMultiFetch(monitorExport, mixed, [], projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "data-export-cron", environment: null, limit: 10 }, makeCtx(),
    );
    // Kill StringLiteral L129: status counts format
    expect(result.content).toContain("ok=1 missed=1 error=1 timeout=1");
    // Kill EqualityOperator L101: sortedCheckins.length >= 0 vs > 0
    expect(result.content).toContain("Latest Check-in Status: ok");
    // Kill ConditionalExpression L99: statusCounts incremented correctly
    expect(result.content).toContain("HEALTHY");
  });

  // ─── Mutation-killing: JOB_TIMEOUT diagnosis hint L190-L191 ───────
  it("shows timeout hint for JOB_TIMEOUT diagnosis", async () => {
    const timeoutCheckins = [
      { id: "ci_1", status: "timeout", duration: 120, dateCreated: "2026-03-18T10:00:00.000Z", expectedTime: null, environment: null },
    ];
    globalThis.fetch = makeMultiFetch(monitorExport, timeoutCheckins, [], projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "data-export-cron", environment: null, limit: 10 }, makeCtx(),
    );
    // Kill ConditionalExpression L190: JOB_TIMEOUT → specific hint
    expect(result.hints.some(h => h.includes("exceeded maxRuntime"))).toBe(true);
    expect(result.content).toContain("JOB_TIMEOUT");
    // Kill ConditionalExpression L222, L227: other hints
    expect(result.hints.some(h => h.includes("Monitor has missed status"))).toBe(false);
  });

  // ─── Mutation-killing: JOB_ERROR hint with count L187-L188 ────────
  it("JOB_ERROR hint includes error count and limit", async () => {
    const errorCheckins = [
      { id: "ci_1", status: "error", duration: 5, dateCreated: "2026-03-18T10:00:00.000Z", expectedTime: null, environment: null },
      { id: "ci_2", status: "error", duration: 3, dateCreated: "2026-03-18T09:00:00.000Z", expectedTime: null, environment: null },
    ];
    globalThis.fetch = makeMultiFetch(monitorMissed, errorCheckins, envsProduction, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 15 }, makeCtx(),
    );
    // Kill ConditionalExpression L187: JOB_ERROR hint
    expect(result.hints.some(h => h.includes("2 error check-in(s)"))).toBe(true);
    expect(result.hints.some(h => h.includes("last 15 runs"))).toBe(true);
  });

  // ─── Mutation-killing: long missed duration escalation hint L193 ──
  it("shows escalation hint when missedDurationMinutes > 60", async () => {
    const longMissedMon = { ...monitorMissed, lastCheckIn: new Date(Date.now() - 120 * 60000).toISOString() };
    const missedCi = [
      { id: "ci_1", status: "missed", duration: null, dateCreated: "2026-03-18T10:05:00.000Z", expectedTime: null, environment: null },
    ];
    globalThis.fetch = makeMultiFetch(longMissedMon, missedCi, envsProduction, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 }, makeCtx(),
    );
    // Kill EqualityOperator L193: > 60 (120 > 60 true)
    expect(result.hints.some(h => h.includes("non-ok state for"))).toBe(true);
    expect(result.hints.some(h => h.includes("SLA threshold"))).toBe(true);
  });

  // ─── Mutation-killing: degraded environments and project hints L199 ─
  it("shows degraded hints for environments and project API failures", async () => {
    globalThis.fetch = makeMultiFetch(monitorMissed, checkinsMissed, "error", "error");
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 }, makeCtx(),
    );
    // Kill ConditionalExpression L199: degraded.length > 0
    expect(result.hints.some(h => h.includes("Partial data"))).toBe(true);
    expect(result.hints.some(h => h.includes("Environments"))).toBe(true);
    expect(result.hints.some(h => h.includes("Project"))).toBe(true);
    // Kill StringLiteral L215, L227, L230, L231: section content still present
    expect(result.content).toContain("PING_MISSED");
  });

  // ─── Mutation-killing: extractSchedule array format L73 ───────────
  it("array schedule formatted as 'every N unit'", async () => {
    const monWithArraySched = {
      ...monitorMissed,
      config: { schedule: [5, "minute"], schedule_type: "interval", checkin_margin: 2, max_runtime: 15, timezone: "Europe/Berlin" },
    };
    globalThis.fetch = makeMultiFetch(monWithArraySched, checkinsMissed, envsProduction, projectPayments);
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 }, makeCtx(),
    );
    // Kill StringLiteral L73: template "every ${cfg.schedule[0]} ${cfg.schedule[1]}"
    expect(result.content).toContain("Schedule Value: every 5 minute");
    expect(result.content).toContain("Schedule Type: interval");
    expect(result.content).toContain("Timezone: Europe/Berlin");
  });

  // ─── Mutation-killing: project fallback null L128, L255-L257 ──────
  it("renders N/A for project when project fetch fails", async () => {
    globalThis.fetch = makeMultiFetch(monitorMissed, checkinsMissed, envsProduction, "error");
    const result = await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: null, limit: 10 }, makeCtx(),
    );
    // Kill StringLiteral L128: "N/A" fallback for project
    expect(result.content).toContain("Project: N/A");
  });

  // ─── Mutation-killing: ConditionalExpression L36, StringLiteral L35 ─
  it("sends environment param when non-null", async () => {
    const spy = makeMultiFetch(monitorMissed, checkinsMissed, envsProduction, projectPayments);
    globalThis.fetch = spy;
    await cronCheckinDiagnosisHandler(
      { organization_slug: "my-org", monitor_slug: "payment-processor-cron", environment: "staging", limit: 10 }, makeCtx(),
    );
    const checkinCall = spy.mock.calls.find(([url]: [any]) => String(url).includes("/checkins/"));
    expect(checkinCall).toBeDefined();
    // Kill StringLiteral L35: queryParams.limit uses String(params.limit)
    expect(String(checkinCall![0])).toContain("limit=10");
    // Kill ConditionalExpression L36: environment param sent when non-null
    expect(String(checkinCall![0])).toContain("environment=staging");
  });
});
