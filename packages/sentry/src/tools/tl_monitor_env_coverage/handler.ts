import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { MonitorEnvCoverageInput } from "./schema.js";
import type {
  MonitorEnvCoverageParams,
  EnvironmentItem,
  MonitorListItem,
  MonitorDetail,
  MonitorEnvironmentItem,
  MonitorWithEnvs,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/sentry-output.js";
import { validateRequiredString } from "../../adapter/sentry-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchEnvironments(
  ctx: ToolContext<SentryClient>,
  orgSlug: string,
): Promise<EnvironmentItem[]> {
  return ctx.provider.get<EnvironmentItem[]>(
    `/organizations/${orgSlug}/environments/`,
    {},
  );
}

async function fetchMonitors(
  ctx: ToolContext<SentryClient>,
  params: MonitorEnvCoverageParams,
): Promise<MonitorListItem[]> {
  const qp: Record<string, string> = {};
  if (params.project_slug) qp["project"] = params.project_slug;
  return ctx.provider.get<MonitorListItem[]>(
    `/organizations/${params.organization_slug}/monitors/`,
    qp,
  );
}

async function fetchMonitorDetail(
  ctx: ToolContext<SentryClient>,
  orgSlug: string,
  monitorSlug: string,
): Promise<MonitorDetail> {
  return ctx.provider.get<MonitorDetail>(
    `/organizations/${orgSlug}/monitors/${monitorSlug}/`,
    {},
  );
}

async function fetchMonitorEnvironments(
  ctx: ToolContext<SentryClient>,
  orgSlug: string,
  monitorSlug: string,
): Promise<MonitorEnvironmentItem[]> {
  return ctx.provider.get<MonitorEnvironmentItem[]>(
    `/organizations/${orgSlug}/monitors/${monitorSlug}/environments/`,
    {},
  );
}

// ─── Enrichment ──────────────────────────────────────────────────

async function enrichMonitorWithEnvs(
  ctx: ToolContext<SentryClient>,
  orgSlug: string,
  monitor: MonitorListItem,
): Promise<MonitorWithEnvs> {
  let currentEnvironments: string[] = [];
  let enrichmentFailed = false;
  try {
    await fetchMonitorDetail(ctx, orgSlug, monitor.slug);
    const envItems = await fetchMonitorEnvironments(ctx, orgSlug, monitor.slug);
    currentEnvironments = envItems.map(e => e.name);
  } catch {
    enrichmentFailed = true;
  }
  return { ...monitor, currentEnvironments, enrichmentFailed };
}

// ─── Format helpers ──────────────────────────────────────────────

function buildGapTable(monitors: MonitorWithEnvs[], max: number): string {
  if (monitors.length === 0) return "## Monitors Missing Environment\n(none)";
  const headers = ["Monitor", "Project", "Current Environments", "Status"];
  const rows: Record<string, string>[] = monitors.slice(0, max).map(m => ({
    "Monitor": m.name,
    "Project": m.project.name,
    "Current Environments": m.enrichmentFailed
      ? "(fetch failed)"
      : (m.currentEnvironments.join(", ") || "(none)"),
    "Status": m.status,
  }));
  return `## Monitors Missing Environment\n${formatCSV(headers, rows)}`;
}

function buildCoveredTable(monitors: MonitorWithEnvs[], max: number): string {
  if (monitors.length === 0) return "## Covered Monitors\n(none)";
  const headers = ["Monitor", "Project", "Current Environments"];
  const rows: Record<string, string>[] = monitors.slice(0, max).map(m => ({
    "Monitor": m.name,
    "Project": m.project.name,
    "Current Environments": m.currentEnvironments.join(", ") || "(none)",
  }));
  return `## Covered Monitors\n${formatCSV(headers, rows)}`;
}

// ─── Handler ─────────────────────────────────────────────────────

export const monitorEnvCoverageHandler = async (
  rawParams: MonitorEnvCoverageParams,
  ctx: ToolContext<SentryClient>,
): Promise<ToolResult & { pagination?: unknown }> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "organization_slug");
  validateRequiredString(p, "target_environment");
  const params = rawParams as unknown as MonitorEnvCoverageParams;

  // Step 1: Fetch environments and monitors in parallel (both CRITICAL, Tier B)
  const [envResult, monitorsResult] = await Promise.allSettled([
    fetchEnvironments(ctx, params.organization_slug),
    fetchMonitors(ctx, params),
  ]);

  if (envResult.status === "rejected") throw envResult.reason;
  if (monitorsResult.status === "rejected") throw monitorsResult.reason;

  const allEnvItems = envResult.value;
  const rawMonitors = monitorsResult.value;

  // Step 2: Transform
  // t1 — extract known environment names and check target existence
  const allEnvironmentNames = new Set(allEnvItems.map(e => e.name));
  const targetEnvExists = allEnvironmentNames.has(params.target_environment);

  // t2 — filter monitors by project_slug if provided (client-side filter)
  const allMonitors = params.project_slug
    ? rawMonitors.filter(m => m.project.slug === params.project_slug)
    : rawMonitors;

  // t3 — enrich each monitor with its environment list via c3+c4 per-monitor iteration
  const monitorsWithEnvs: MonitorWithEnvs[] = [];
  for (const monitor of allMonitors) {
    monitorsWithEnvs.push(await enrichMonitorWithEnvs(ctx, params.organization_slug, monitor));
  }

  // t4 — partition into covered and uncovered
  const uncoveredMonitors = monitorsWithEnvs.filter(
    m => !m.currentEnvironments.includes(params.target_environment),
  );
  const coveredMonitors = monitorsWithEnvs.filter(
    m => m.currentEnvironments.includes(params.target_environment),
  );

  // t5 — sort gap list by project.name ASC then monitor.name ASC
  const sortedGapList = [...uncoveredMonitors].sort((a, b) => {
    const pc = a.project.name.localeCompare(b.project.name);
    return pc !== 0 ? pc : a.name.localeCompare(b.name);
  });

  // t6 — aggregate coverage summary
  const total_monitors = allMonitors.length;
  const uncovered_count = uncoveredMonitors.length;
  const covered_count = total_monitors - uncovered_count;
  const coverage_pct =
    total_monitors > 0 ? Math.round((covered_count / total_monitors) * 100) : 0;

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");

  const contextLine =
    `Showing ${total_monitors} monitors in ${params.organization_slug} — ` +
    `${covered_count} covered, ${uncovered_count} missing '${params.target_environment}' ` +
    `(${coverage_pct}% coverage)`;

  const summaryKV = [
    "## Coverage Summary",
    `Total Monitors: ${total_monitors}`,
    `Covered: ${covered_count}`,
    `Missing '${params.target_environment}': ${uncovered_count}`,
    `Coverage: ${coverage_pct}%`,
  ].join("\n");

  const content = [
    contextLine,
    summaryKV,
    buildGapTable(sortedGapList, maxResults),
    buildCoveredTable(coveredMonitors, maxResults),
  ].join("\n\n");

  const { content: trimmed, pagination } = enforceTokenBudget(
    content,
    budget,
    total_monitors,
    Math.min(total_monitors, maxResults),
    0,
  );

  // Step 4: Hints
  const hints: string[] = [
    "Monitor status values: ok, error, missed_checkin, timeout, disabled",
    "An environment must have received at least one check-in to appear in a monitor's environment list",
    "Monitors listed as missing the target environment require a configuration update to begin tracking check-ins for that environment",
    "Re-run this tool after updating monitor configs to verify full environment coverage",
  ];

  if (uncovered_count === 0 && total_monitors > 0) {
    hints.push(
      `All ${total_monitors} monitors are already configured for environment '${params.target_environment}' — no gaps detected`,
    );
  }
  if (uncovered_count > 0) {
    hints.push(
      `${uncovered_count} monitor(s) are missing environment '${params.target_environment}' and require a configuration update before onboarding is complete`,
    );
  }
  if (!targetEnvExists) {
    hints.push(
      `Environment '${params.target_environment}' has not yet received any check-ins in this organization — verify the environment name is spelled correctly or that the environment has been active`,
    );
  }
  if (total_monitors === 0) {
    hints.push(
      "No cron monitors found for this organization; create monitors at Sentry → Crons before running a coverage check",
    );
  }

  return { content: trimmed, hints, pagination };
};

void MonitorEnvCoverageInput;
