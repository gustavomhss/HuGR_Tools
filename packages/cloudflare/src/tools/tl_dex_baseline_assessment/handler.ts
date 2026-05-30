import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import { DexBaselineAssessmentInput } from "./schema.js";
import type {
  DexBaselineAssessmentParams,
  DexTestOverview,
  UniqueDeviceCount,
  DexRule,
  FleetDevice,
  ResultInfo,
  TestWithParticipation,
  CapacitySummary,
  FleetColoGroup,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchDexTests(
  ctx: ToolContext<CloudflareClient>,
  params: DexBaselineAssessmentParams,
): Promise<CloudflareResponse<DexTestOverview[]>> {
  const query: Record<string, string> = {
    page: String(params.page ?? 1),
    per_page: String(params.per_page ?? 50),
  };
  if (params.from) query.from = params.from;
  if (params.to) query.to = params.to;
  return ctx.provider.get<DexTestOverview[]>(
    `/accounts/${params.account_id}/dex/tests/overview`,
    query,
  );
}

async function fetchUniqueDevices(
  ctx: ToolContext<CloudflareClient>,
  params: DexBaselineAssessmentParams,
): Promise<CloudflareResponse<UniqueDeviceCount[]>> {
  const query: Record<string, string> = {};
  if (params.from) query.from = params.from;
  if (params.to) query.to = params.to;
  return ctx.provider.get<UniqueDeviceCount[]>(
    `/accounts/${params.account_id}/dex/tests/unique-devices`,
    query,
  );
}

async function fetchDexRules(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<DexRule[]>> {
  return ctx.provider.get<DexRule[]>(
    `/accounts/${accountId}/dex/rules`,
  );
}

async function fetchFleetDevices(
  ctx: ToolContext<CloudflareClient>,
  params: DexBaselineAssessmentParams,
): Promise<CloudflareResponse<FleetDevice[]>> {
  const query: Record<string, string> = {
    page: String(params.page ?? 1),
    per_page: String(params.per_page ?? 50),
  };
  if (params.from) query.from = params.from;
  if (params.to) query.to = params.to;
  return ctx.provider.get<FleetDevice[]>(
    `/accounts/${params.account_id}/dex/fleet-status/devices`,
    query,
  );
}

// ─── Transformation helpers ───────────────────────────────────────

function joinTestsWithParticipation(
  tests: DexTestOverview[],
  uniqueDevices: UniqueDeviceCount[],
): TestWithParticipation[] {
  const deviceMap = new Map<string, number>();
  for (const ud of uniqueDevices) {
    deviceMap.set(ud.test_id, ud.unique_device_count);
  }
  return tests
    .map((t) => ({ ...t, unique_device_count: deviceMap.get(t.test_id) ?? 0 }))
    .sort((a, b) => b.unique_device_count - a.unique_device_count);
}

function computeCapacitySummary(tests: TestWithParticipation[]): CapacitySummary {
  const total_tests = tests.length;
  const http_tests = tests.filter((t) => t.kind === "http").length;
  const traceroute_tests = tests.filter((t) => t.kind === "traceroute").length;
  const total_unique_devices = tests.reduce((sum, t) => sum + t.unique_device_count, 0);
  const avg_participation_rate =
    total_tests > 0 ? Math.round((total_unique_devices / total_tests) * 100) / 100 : 0;
  return { total_tests, http_tests, traceroute_tests, total_unique_devices, avg_participation_rate };
}

function groupFleetByColo(devices: FleetDevice[]): FleetColoGroup[] {
  const coloMap = new Map<string, { count: number; platforms: Record<string, number> }>();
  for (const device of devices) {
    const entry = coloMap.get(device.colo) ?? { count: 0, platforms: {} };
    entry.count += 1;
    entry.platforms[device.platform] = (entry.platforms[device.platform] ?? 0) + 1;
    coloMap.set(device.colo, entry);
  }
  return Array.from(coloMap.entries())
    .map(([colo, { count, platforms }]) => ({ colo, device_count: count, platform_breakdown: platforms }))
    .sort((a, b) => b.device_count - a.device_count);
}

// ─── Format helpers ───────────────────────────────────────────────

function buildKVSection(summary: CapacitySummary): string {
  return [
    `Total Tests: ${summary.total_tests}`,
    `HTTP Tests: ${summary.http_tests}`,
    `Traceroute Tests: ${summary.traceroute_tests}`,
    `Total Unique Devices: ${summary.total_unique_devices}`,
    `Avg Participation Rate: ${summary.avg_participation_rate}`,
  ].join("\n");
}

function buildTestsTable(tests: TestWithParticipation[]): string {
  if (tests.length === 0) return "No active tests configured";
  const headers = ["Test Name", "Type", "Target", "Device Count", "Unique Devices", "Avg Score", "Scheduled"];
  const rows: Record<string, string>[] = tests.map((t) => ({
    "Test Name": t.name,
    "Type": t.kind,
    "Target": t.target,
    "Device Count": String(t.device_count),
    "Unique Devices": String(t.unique_device_count),
    "Avg Score": String(t.avg_tracker_score),
    "Scheduled": String(t.scheduled),
  }));
  return formatCSV(headers, rows);
}

function buildFleetTable(fleet: FleetColoGroup[]): string {
  if (fleet.length === 0) return "No fleet devices found";
  const headers = ["Colo", "Device Count", "Platform Breakdown"];
  const rows: Record<string, string>[] = fleet.map((f) => ({
    "Colo": f.colo,
    "Device Count": String(f.device_count),
    "Platform Breakdown": Object.entries(f.platform_breakdown)
      .map(([p, c]) => `${p}:${c}`)
      .join(", "),
  }));
  return formatCSV(headers, rows);
}

function buildRulesTable(rules: DexRule[]): string {
  const active = rules.filter((r) => r.enabled);
  if (active.length === 0) return "No active scheduling rules configured";
  const headers = ["Rule Name", "Enabled", "Precedence", "Expression"];
  const rows: Record<string, string>[] = active.map((r) => ({
    "Rule Name": r.name,
    "Enabled": String(r.enabled),
    "Precedence": String(r.precedence),
    "Expression": r.expression,
  }));
  return formatCSV(headers, rows);
}

function buildDynamicHints(
  summary: CapacitySummary,
  fleetByColo: FleetColoGroup[],
  dexRules: DexRule[],
): string[] {
  const hints: string[] = [];
  if (summary.total_tests === 0) {
    hints.push("No active DEX tests found — this account has no existing test coverage to baseline from");
  }
  if (summary.total_tests > 0 && summary.avg_participation_rate < 5) {
    hints.push(
      `${summary.avg_participation_rate} average devices per test — consider expanding device targeting rules before establishing baselines`,
    );
  }
  if (fleetByColo.length === 0) {
    hints.push("No fleet devices found — ensure WARP client is enrolled and connected on target devices");
  }
  if (dexRules.length === 0) {
    hints.push("No DEX scheduling rules configured — tests will run on default schedule intervals");
  }
  if (summary.http_tests === 0 && summary.traceroute_tests === 0) {
    hints.push(
      "No HTTP or traceroute tests configured — baseline collection cannot begin without at least one test of each type per endpoint",
    );
  }
  return hints;
}

// ─── Handler ──────────────────────────────────────────────────────

void DexBaselineAssessmentInput;

export const dexBaselineAssessmentHandler = async (
  rawParams: DexBaselineAssessmentParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as DexBaselineAssessmentParams;

  // Step 1: Fetch (all 4 in parallel)
  const [r1, r2, r3, r4] = await Promise.allSettled([
    fetchDexTests(ctx, params),
    fetchUniqueDevices(ctx, params),
    fetchDexRules(ctx, params.account_id),
    fetchFleetDevices(ctx, params),
  ]);

  if (r1.status === "rejected") throw noDataError("DexTest", "DEX test overview fetch");

  const testsRaw: DexTestOverview[] = r1.value.result ?? [];
  const uniqueDevicesData: UniqueDeviceCount[] = r2.status === "fulfilled" ? (r2.value.result ?? []) : [];
  const dexRulesData: DexRule[] = r3.status === "fulfilled" ? (r3.value.result ?? []) : [];
  const fleetDevicesData: FleetDevice[] = r4.status === "fulfilled" ? (r4.value.result ?? []) : [];

  const degraded: string[] = [];
  if (r2.status === "rejected") degraded.push("UniqueDevices");
  if (r4.status === "rejected") degraded.push("FleetDevices");

  // Step 2: Transform
  const testsOverview = testsRaw.filter((t) => t.enabled);
  const testsWithParticipation = joinTestsWithParticipation(testsOverview, uniqueDevicesData);
  const capacitySummary = computeCapacitySummary(testsWithParticipation);
  const fleetByColo = groupFleetByColo(fleetDevicesData);

  // Step 3: Format output
  const maxResults = getMaxResults("concise");
  const total = testsWithParticipation.length;
  const shownTests = testsWithParticipation.slice(0, maxResults);

  const contextLine = `DEX baseline assessment for account ${params.account_id}: ${capacitySummary.total_tests} active tests across ${fleetDevicesData.length} fleet devices in ${fleetByColo.length} office locations`;

  const sections = [
    contextLine,
    "",
    "## Test Capacity Overview",
    buildKVSection(capacitySummary),
    "",
    "## Active Tests with Device Participation",
    buildTestsTable(shownTests),
    "",
    "## Fleet Distribution by Office (Colo)",
    buildFleetTable(fleetByColo),
    "",
    "## Active Scheduling Rules",
    buildRulesTable(dexRulesData),
  ].join("\n");

  const budget = getTokenBudget("concise", ctx.env);
  const { content: trimmed, pagination } = enforceTokenBudget(
    sections, budget, total, shownTests.length, 0,
  );

  // Step 4: Hints
  const hints: string[] = [
    "DEX test kinds: 'http' for HTTP synthetic tests measuring availability and latency, 'traceroute' for network path analysis",
    "Colo represents the Cloudflare data center nearest to the device and is used as a proxy for office or regional grouping",
    "Device participation rate indicates how many unique devices have executed each test — low rates may indicate enrollment or targeting gaps",
    ...buildDynamicHints(capacitySummary, fleetByColo, dexRulesData),
  ];

  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};
