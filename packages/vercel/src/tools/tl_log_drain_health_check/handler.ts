import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { LogDrainHealthCheckInput } from "./schema.js";
import type {
  LogDrainHealthCheckParams,
  DrainListItem,
  LogDrainDetail,
  FleetContext,
  HealthVerdict,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/vercel-output.js";
import { noDataError, validateRequiredString, isVercelFeatureError, featureNotAvailableResult } from "../../adapter/vercel-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchLogDrains(
  ctx: ToolContext<VercelClient>,
  params: { teamId?: string | null },
): Promise<DrainListItem[]> {
  const queryParams: Record<string, string> = {};
  if (params.teamId) queryParams["teamId"] = params.teamId;
  const response = await ctx.provider.get<{ drains: DrainListItem[] }>(
    "/v1/log-drains",
    queryParams,
  );
  return response.drains ?? [];
}

async function fetchLogDrainDetail(
  ctx: ToolContext<VercelClient>,
  params: { drainId: string; teamId?: string | null },
): Promise<LogDrainDetail> {
  const queryParams: Record<string, string> = {};
  if (params.teamId) queryParams["teamId"] = params.teamId;
  return ctx.provider.get<LogDrainDetail>(
    `/v1/log-drains/${params.drainId}`,
    queryParams,
  );
}

// ─── Compute helpers ──────────────────────────────────────────────

function computeHealthVerdict(drain: LogDrainDetail): HealthVerdict {
  let verdict: "HEALTHY" | "DISABLED" | "UNKNOWN";
  if (drain.status === "enabled") verdict = "HEALTHY";
  else if (drain.status === "disabled") verdict = "DISABLED";
  else verdict = "UNKNOWN";

  const ageInDays = Math.floor((Date.now() - drain.createdAt) / 86400000);
  const sourceWarning = drain.sources === null || drain.sources.length === 0;
  const environmentsWarning = drain.environments === null || drain.environments.length === 0;

  return { verdict, ageInDays, sourceWarning, environmentsWarning };
}

function deriveFleetContext(drains: DrainListItem[], drainId: string): FleetContext {
  return {
    totalDrains: drains.length,
    enabledDrains: drains.filter((d) => d.status === "enabled").length,
    disabledDrains: drains.filter((d) => d.status === "disabled").length,
    drainPresentInFleet: drains.some((d) => d.id === drainId),
  };
}

// ─── Format helpers ───────────────────────────────────────────────

function formatHealthVerdictSection(drain: LogDrainDetail, hv: HealthVerdict): string {
  return [
    "## Health Verdict",
    `Verdict: ${hv.verdict}`,
    `Status: ${drain.status}`,
    `Age (days): ${hv.ageInDays}`,
    `Source Warning: ${hv.sourceWarning}`,
    `Environment Warning: ${hv.environmentsWarning}`,
  ].join("\n");
}

function buildConfigRows(drain: LogDrainDetail, maxRows: number): Record<string, string>[] {
  const rows: Record<string, string>[] = [
    { "Field": "ID", "Value": drain.id },
    { "Field": "URL", "Value": drain.url },
    { "Field": "Sources", "Value": drain.sources?.join(", ") || "none" },
    { "Field": "Environments", "Value": drain.environments?.join(", ") || "none" },
    { "Field": "Project IDs", "Value": drain.projectIds?.join(", ") || "all projects" },
    { "Field": "Integration Config", "Value": drain.integrationConfigurationId ?? "none" },
  ];
  return rows.slice(0, maxRows);
}

function formatFleetContextSection(fleet: FleetContext): string {
  return [
    "## Fleet Context",
    `Total Drains: ${fleet.totalDrains ?? "N/A"}`,
    `Enabled Drains: ${fleet.enabledDrains ?? "N/A"}`,
    `Disabled Drains: ${fleet.disabledDrains ?? "N/A"}`,
    `Drain Present in Fleet: ${fleet.drainPresentInFleet ?? "N/A"}`,
  ].join("\n");
}

// ─── Handler ──────────────────────────────────────────────────────

export const logDrainHealthCheckHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<VercelClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as LogDrainHealthCheckParams;
  validateRequiredString(params.drain_id, "drain_id");

  // Step 1: Fetch data (parallel — no dependency between c1 and c2)
  const [r1, r2] = await Promise.allSettled([
    fetchLogDrains(ctx, { teamId: params.team_id }),
    fetchLogDrainDetail(ctx, { drainId: params.drain_id, teamId: params.team_id }),
  ]);

  // c2 is CRITICAL — raise on any failure
  if (r2.status === "rejected") {
    const featureMsg = isVercelFeatureError(r2.reason);
    if (featureMsg) return featureNotAvailableResult("Log Drain Health Check", featureMsg);
    throw noDataError("LogDrain", `drain ID ${params.drain_id}`);
  }

  const drainDetail = r2.value;

  // c1 is ENRICHMENT — degrade gracefully on failure (RETURN_EMPTY on 500)
  const drains = r1.status === "fulfilled" ? r1.value : [];
  const fleetUnavailable = r1.status === "rejected";

  // Step 2: Transform
  const healthVerdict = computeHealthVerdict(drainDetail);
  const fleetContext: FleetContext = fleetUnavailable
    ? { totalDrains: null, enabledDrains: null, disabledDrains: null, drainPresentInFleet: null, unavailable: true }
    : deriveFleetContext(drains, params.drain_id);

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");

  const configRows = buildConfigRows(drainDetail, maxResults);
  const configSection = `## Drain Configuration\n${formatCSV(["Field", "Value"], configRows)}`;

  const contextLine = `Log drain ${params.drain_id} | Status: ${drainDetail.status} | Verdict: ${healthVerdict.verdict} | Age: ${healthVerdict.ageInDays} days`;
  const content = [
    contextLine,
    "",
    formatHealthVerdictSection(drainDetail, healthVerdict),
    "",
    configSection,
    "",
    formatFleetContextSection(fleetContext),
  ].join("\n");

  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

  // Step 4: Hints
  const hints: string[] = [
    "LogDrain status values: 'enabled' = actively delivering logs, 'disabled' = delivery paused.",
    "Sources array defines which log types are forwarded: 'build', 'lambda', 'static', 'edge'. An empty sources array means no logs will be delivered.",
    "Scoped drains with projectIds deliver logs only from the listed projects. Drains with empty projectIds deliver from all team projects.",
    "Custom headers are redacted in this output. Verify authentication headers (e.g., API keys) directly in the Vercel dashboard if delivery is failing.",
  ];

  if (healthVerdict.verdict === "DISABLED") {
    hints.push(
      `Drain is disabled — no logs are being delivered. Re-enable via Vercel dashboard or PATCH /v1/log-drains/${params.drain_id} with { "status": "enabled" }.`,
    );
  }
  if (healthVerdict.sourceWarning) {
    hints.push("Drain has no configured sources. Logs will not be delivered until at least one source (build, lambda, static, edge) is added.");
  }
  if (healthVerdict.environmentsWarning) {
    hints.push("Drain has no environment filter configured. Verify whether production, preview, and development environments are intended to be covered.");
  }
  if (fleetContext.drainPresentInFleet === false) {
    hints.push(`Drain ID ${params.drain_id} was not found in the team fleet list. The drain may have been deleted or belongs to a different team.`);
  }
  if (healthVerdict.verdict === "HEALTHY") {
    hints.push(`Drain configuration appears healthy. If logs are still silent, investigate the destination endpoint ${drainDetail.url} for availability, authentication failures, or TLS errors.`);
  }
  if (drainDetail.integrationConfigurationId !== null) {
    hints.push(`This drain is linked to integration configuration ${drainDetail.integrationConfigurationId}. If the integration was revoked or reconfigured, log delivery may have stopped.`);
  }

  return { content: trimmed, hints, pagination };
};

void LogDrainHealthCheckInput;
