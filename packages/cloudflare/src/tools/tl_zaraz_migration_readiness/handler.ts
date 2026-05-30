// ─── Imports ─────────────────────────────────────────────────────

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import { ZarazMigrationReadinessInput } from "./schema.js";
import type {
  ZarazMigrationReadinessParams,
  ZoneInfo,
  ZoneHistoryEntry,
  PerZoneAssessment,
  MigrationSummary,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";

// ─── Internal API response types ─────────────────────────────────

interface ZarazConfigResult {
  tools?: Record<string, { type: string; enabled: boolean; name: string }>;
  triggers?: Record<string, { loadRules: unknown[]; excludeRules: unknown[] }>;
  consent?: { enabled: boolean };
  settings?: { autoInjectScript: boolean };
}

interface ZarazHistoryEntry {
  id: number;
  description: string;
  createdAt: string;
  createdBy: string;
}

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchZones(
  ctx: ToolContext<CloudflareClient>,
  namePattern: string,
): Promise<CloudflareResponse<Array<{ id: string; name: string; status: string }>>> {
  return ctx.provider.get<Array<{ id: string; name: string; status: string }>>("/zones", { name: namePattern });
}

async function fetchZarazConfig(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<CloudflareResponse<ZarazConfigResult | null>> {
  return ctx.provider.get<ZarazConfigResult | null>(`/zones/${zoneId}/settings/zaraz/config`);
}

async function fetchZarazWorkflow(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<CloudflareResponse<{ workflow: string } | null>> {
  return ctx.provider.get<{ workflow: string } | null>(`/zones/${zoneId}/settings/zaraz/workflow`);
}

async function fetchZarazHistory(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
  limit: number,
): Promise<CloudflareResponse<ZarazHistoryEntry[] | null>> {
  return ctx.provider.get<ZarazHistoryEntry[] | null>(
    `/zones/${zoneId}/settings/zaraz/history/configs`,
    { limit: String(limit) },
  );
}

// ─── Build helpers ────────────────────────────────────────────────

function buildAllZones(discoveredZones: ZoneInfo[], zoneIds: string[]): ZoneInfo[] {
  const zones: ZoneInfo[] = [...discoveredZones];
  const existingIds = new Set(zones.map((z) => z.id));
  for (const id of zoneIds) {
    if (!existingIds.has(id)) {
      zones.push({ id, name: id });
    }
  }
  return zones;
}

async function processZoneData(
  ctx: ToolContext<CloudflareClient>,
  zone: ZoneInfo,
  historyLimit: number,
): Promise<PerZoneAssessment> {
  // c2 is CRITICAL — errors propagate
  const configResp = await fetchZarazConfig(ctx, zone.id);

  // c3, c4 are ENRICHMENT — catch and use fallbacks
  const [workflowResult, historyResult] = await Promise.allSettled([
    fetchZarazWorkflow(ctx, zone.id),
    fetchZarazHistory(ctx, zone.id, historyLimit),
  ]);

  // t3: extract config snapshot
  const cfg = configResp.result;
  const config_available = cfg !== null;
  const tools_count = config_available ? Object.keys(cfg?.tools ?? {}).length : 0;
  const triggers_count = config_available ? Object.keys(cfg?.triggers ?? {}).length : 0;
  const consent_enabled = cfg?.consent?.enabled ?? false;
  const auto_inject = cfg?.settings?.autoInjectScript ?? false;

  // t4: extract workflow status
  const workflowResp = workflowResult.status === "fulfilled" ? workflowResult.value : null;
  const workflow = workflowResp?.result?.workflow ?? "unknown";
  const is_locked = workflow !== "open" && workflow !== "unknown";

  // t5: extract history
  const historyResp = historyResult.status === "fulfilled" ? historyResult.value : null;
  const rawEntriesValue = historyResp?.result;
  const rawEntries = Array.isArray(rawEntriesValue) ? rawEntriesValue : [];
  const history_entries: ZoneHistoryEntry[] = [...rawEntries]
    .sort((a, b) => b.id - a.id)
    .slice(0, historyLimit)
    .map((e) => ({
      id: String(e.id),
      description: e.description,
      createdAt: e.createdAt,
      createdBy: e.createdBy,
    }));

  // t6: compute per-zone readiness
  const blockers: string[] = [];
  let readiness_status: string;
  if (!config_available) {
    readiness_status = "ERROR";
    blockers.push("Zaraz configuration unavailable — verify zone ID and API permissions");
  } else if (is_locked) {
    readiness_status = "BLOCKED";
    blockers.push("Workflow locked — changes require approval before publish");
  } else {
    readiness_status = "READY";
  }

  return {
    zone_id: zone.id,
    zone_name: zone.name,
    tools_count,
    triggers_count,
    consent_enabled,
    auto_inject,
    workflow,
    readiness_status,
    blockers,
    history_entries,
  };
}

function computeMigrationSummary(
  assessments: PerZoneAssessment[],
  migrationContext: string,
): MigrationSummary {
  const total_zones = assessments.length;
  const ready_count = assessments.filter((z) => z.readiness_status === "READY").length;
  const blocked_count = assessments.filter((z) => z.readiness_status === "BLOCKED").length;
  const error_count = assessments.filter((z) => z.readiness_status === "ERROR").length;
  const overall_status =
    blocked_count === 0 && error_count === 0 && total_zones > 0
      ? "READY_TO_MIGRATE"
      : "NOT_READY";
  return { total_zones, ready_count, blocked_count, error_count, overall_status, migration_context: migrationContext };
}

function buildHints(summary: MigrationSummary, workflowUnavailableZones: string[]): string[] {
  const hints: string[] = [
    "Zaraz workflow values: 'open' means changes can be published freely; any other value (e.g. 'review') means the zone is in an approval workflow and publishes are gated.",
    "Configuration export endpoint (GET /zones/{zone_id}/settings/zaraz/export) provides a full JSON snapshot for offline rollback storage — call separately per zone after completing the pre-migration assessment.",
    "Zaraz configuration is a monolithic JSON object per zone; cross-zone comparison requires external diffing logic as no built-in diff or dry-run endpoint exists in the API.",
  ];
  if (summary.blocked_count > 0) {
    hints.push(`${summary.blocked_count} zone(s) have locked workflows — resolve workflow locks or obtain approval before proceeding with migration`);
  }
  if (summary.error_count > 0) {
    hints.push(`${summary.error_count} zone(s) returned errors during configuration retrieval — verify the API token has zone:read and zaraz:edit permissions for all target zones`);
  }
  if (summary.blocked_count === 0 && summary.error_count === 0 && summary.total_zones > 0) {
    hints.push(`All ${summary.total_zones} zone(s) are in READY state — migration can proceed without workflow conflicts`);
  }
  if (summary.total_zones === 0) {
    hints.push("No zones were resolved — verify that zone_ids are valid or that zone_name_pattern matches at least one zone in the account");
  }
  if (workflowUnavailableZones.length > 0) {
    hints.push(`Workflow status unavailable for zone(s): ${workflowUnavailableZones.join(", ")} — treated as unlocked`);
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const zarazMigrationReadinessHandler = async (
  rawParams: ZarazMigrationReadinessParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as ZarazMigrationReadinessParams;

  // ── Step 1: Fetch zone discovery (c1 — ENRICHMENT) ──────────
  let discoveredZones: ZoneInfo[] = [];
  if (params.zone_name_pattern) {
    const zonesResp = await fetchZones(ctx, params.zone_name_pattern);
    const pattern = params.zone_name_pattern.toLowerCase();
    discoveredZones = (zonesResp.result ?? [])
      .filter((z) => z.name.toLowerCase().includes(pattern))
      .map((z) => ({ id: z.id, name: z.name }));
  }

  // ── Step 2: Build all_zones (t1 + t2) ───────────────────────
  const all_zones = buildAllZones(discoveredZones, params.zone_ids);
  if (all_zones.length === 0) {
    throw noDataError("zones", "zone_ids or zone_name_pattern");
  }

  // ── Step 3: Process each zone in parallel (c2/c3/c4 per zone) ──
  const historyLimit = params.history_limit ?? 5;
  const zoneResults = await Promise.allSettled(
    all_zones.map((zone) => processZoneData(ctx, zone, historyLimit)),
  );

  const per_zone_assessment: PerZoneAssessment[] = zoneResults
    .filter((r) => r.status === "fulfilled")
    .map((r) => (r as PromiseFulfilledResult<PerZoneAssessment>).value);

  if (per_zone_assessment.length === 0) {
    const firstRejection = zoneResults.find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
    if (firstRejection) throw firstRejection.reason as Error;
    throw noDataError("zone assessments", "all zones failed");
  }

  // ── Step 4: Aggregate summary (t7) ──────────────────────────
  const summary = computeMigrationSummary(per_zone_assessment, params.migration_context ?? "");

  // ── Step 5: Format output ────────────────────────────────────
  const budget = getTokenBudget("concise", ctx.env);
  const maxZoneRows = getMaxResults("concise");
  const shownAssessments = per_zone_assessment.slice(0, maxZoneRows);

  // Section 1: Migration Readiness Summary (KV_PAIRS)
  const kvLines = [
    `Overall Status: ${summary.overall_status}`,
    `Total Zones: ${summary.total_zones}`,
    `Ready: ${summary.ready_count}`,
    `Blocked: ${summary.blocked_count}`,
    `Errors: ${summary.error_count}`,
    ...(summary.migration_context ? [`Migration Context: ${summary.migration_context}`] : []),
  ];
  const summarySection = `## Migration Readiness Summary\n${kvLines.join("\n")}`;

  // Section 2: Per-Zone Assessment (TABLE)
  const assessmentRows: Record<string, string>[] = shownAssessments.map((z) => ({
    "Zone": z.zone_name,
    "Workflow Status": z.workflow,
    "Tools": String(z.tools_count),
    "Triggers": String(z.triggers_count),
    "Readiness": z.readiness_status,
    "Blockers": z.blockers.join("; "),
  }));
  const assessmentCSV = formatCSV(
    ["Zone", "Workflow Status", "Tools", "Triggers", "Readiness", "Blockers"],
    assessmentRows,
  );
  const assessmentSection = `## Per-Zone Assessment\n${assessmentCSV}`;

  // Section 3: Recent Configuration History (TABLE)
  const historyRows: Record<string, string>[] = per_zone_assessment.flatMap((z) =>
    z.history_entries.map((e) => ({
      "Zone": z.zone_name,
      "Version": e.id,
      "Description": e.description,
      "Changed At": e.createdAt,
      "Changed By": e.createdBy,
    })),
  );
  const historyCSV = formatCSV(
    ["Zone", "Version", "Description", "Changed At", "Changed By"],
    historyRows,
  );
  const historySection =
    historyRows.length > 0
      ? `## Recent Configuration History\n${historyCSV}`
      : `## Recent Configuration History\nNo history entries available.`;

  const contextLine = `Assessed ${summary.total_zones} zones for Zaraz migration readiness (${summary.ready_count} ready, ${summary.blocked_count} blocked, ${summary.error_count} errors)`;
  const content = `${contextLine}\n\n${summarySection}\n\n${assessmentSection}\n\n${historySection}`;

  const totalItems = per_zone_assessment.length + historyRows.length;
  const shownItems = shownAssessments.length + historyRows.length;
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, totalItems, shownItems, 0,
  );

  // ── Step 6: Hints ────────────────────────────────────────────
  const workflowUnavailableZones = per_zone_assessment
    .filter((z) => z.workflow === "unknown")
    .map((z) => z.zone_name);
  const hints = buildHints(summary, workflowUnavailableZones);

  return { content: trimmed, hints, pagination };
};

void ZarazMigrationReadinessInput;
