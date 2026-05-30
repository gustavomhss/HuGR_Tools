import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { LogDrainConfigPreflightInput } from "./schema.js";
import type {
  LogDrainConfigPreflightParams,
  DrainItem,
  IntegrationItem,
  ConflictCheck,
  PostCreationState,
} from "./types.js";
import { formatCSV } from "../../adapter/vercel-output.js";
import {
  enforceTokenBudget,
  getTokenBudget,
  getMaxResults,
} from "../../adapter/vercel-output.js";
import { validateRequiredString } from "../../adapter/vercel-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchLogDrains(
  ctx: ToolContext<VercelClient>,
  params: LogDrainConfigPreflightParams,
): Promise<DrainItem[]> {
  const raw = await ctx.provider.get<
    { drains?: DrainItem[] } | DrainItem[]
  >("/v1/log-drains", { teamId: params.team_id });
  if (Array.isArray(raw)) return raw;
  return (raw as { drains?: DrainItem[] }).drains ?? [];
}

async function fetchIntegrations(
  ctx: ToolContext<VercelClient>,
  params: LogDrainConfigPreflightParams,
): Promise<IntegrationItem[]> {
  const raw = await ctx.provider.get<
    { configurations?: IntegrationItem[] } | IntegrationItem[]
  >("/v1/integrations/configurations", { teamId: params.team_id, view: "account" });
  if (Array.isArray(raw)) return raw;
  return (raw as { configurations?: IntegrationItem[] }).configurations ?? [];
}

async function fetchSingleDrain(
  ctx: ToolContext<VercelClient>,
  params: { team_id: string; drain_id: string },
): Promise<DrainItem> {
  return ctx.provider.get<DrainItem>(`/v1/log-drains/${params.drain_id}`, {
    teamId: params.team_id,
  });
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeConflictCheck(
  datadogDrains: DrainItem[],
  datadogIntegrations: IntegrationItem[],
): ConflictCheck {
  return {
    hasDuplicate: datadogDrains.length > 0,
    conflictingDrainIds: datadogDrains.map((d) => d.id),
    recommendedIntegrationId:
      datadogIntegrations.length > 0
        ? (datadogIntegrations[0]?.id ?? null)
        : null,
  };
}

function derivePostCreationState(
  raw: DrainItem | null,
): PostCreationState | null {
  if (raw === null) return null;
  return {
    id: raw.id,
    url: raw.url,
    sources: raw.sources,
    status: raw.status,
    integrationConfigurationId: raw.integrationConfigurationId,
    createdAt: new Date(raw.createdAt).toISOString(),
  };
}

// ─── Format helpers ──────────────────────────────────────────────

function buildIntegrationsSection(
  datadogIntegrations: IntegrationItem[],
  maxResults: number,
): string {
  const headers = ["ID", "Slug", "Source", "Created"];
  const rows: Record<string, string>[] = datadogIntegrations
    .slice(0, maxResults)
    .map((i) => ({
      "ID": i.id,
      "Slug": i.slug,
      "Source": i.source,
      "Created": new Date(i.createdAt).toISOString(),
    }));
  return rows.length === 0
    ? "(no Datadog integration configurations found)"
    : formatCSV(headers, rows);
}

function buildDrainsSection(
  drainList: DrainItem[],
  maxResults: number,
): { csv: string; shown: DrainItem[] } {
  const headers = ["ID", "URL", "Sources", "Status", "Created"];
  const shown = drainList.slice(0, maxResults);
  const rows: Record<string, string>[] = shown.map((d) => ({
    "ID": d.id,
    "URL": d.url,
    "Sources": d.sources.join(", "),
    "Status": d.status,
    "Created": new Date(d.createdAt).toISOString(),
  }));
  const csv =
    rows.length === 0
      ? "(no existing log drains found)"
      : formatCSV(headers, rows);
  return { csv, shown };
}

function buildConflictSection(check: ConflictCheck): string {
  return [
    `Has Duplicate: ${String(check.hasDuplicate)}`,
    `Conflicting Drain IDs: ${check.conflictingDrainIds.length > 0 ? check.conflictingDrainIds.join(", ") : "none"}`,
    `Recommended Integration ID: ${check.recommendedIntegrationId ?? "none"}`,
  ].join("\n");
}

function buildPostCreationSection(state: PostCreationState | null): string {
  if (state === null) {
    return "No drain ID provided or drain not found.";
  }
  return [
    `ID: ${state.id}`,
    `URL: ${state.url}`,
    `Sources: ${state.sources.join(", ")}`,
    `Status: ${state.status}`,
    `Integration Config ID: ${state.integrationConfigurationId ?? "none"}`,
    `Created: ${state.createdAt}`,
  ].join("\n");
}

// ─── Handler ─────────────────────────────────────────────────────

export const logDrainConfigPreflightHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<VercelClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as LogDrainConfigPreflightParams;
  validateRequiredString(params.team_id, "team_id");

  // Step 1: Fetch c1 and c2 in parallel (both CRITICAL)
  const [r1, r2] = await Promise.allSettled([
    fetchLogDrains(ctx, params),
    fetchIntegrations(ctx, params),
  ]);

  if (r1.status === "rejected") throw r1.reason as Error;
  if (r2.status === "rejected") throw r2.reason as Error;

  const drainList = r1.value;
  const allIntegrations = r2.value;

  // Step 2: Fetch c3 (OPTIONAL) — only if drain_id provided
  let singleDrainRaw: DrainItem | null = null;
  if (params.drain_id) {
    try {
      singleDrainRaw = await fetchSingleDrain(ctx, {
        team_id: params.team_id,
        drain_id: params.drain_id,
      });
    } catch {
      singleDrainRaw = null;
    }
  }

  // t2: Filter Datadog integrations
  const datadogIntegrations = allIntegrations.filter(
    (i) =>
      i.slug.toLowerCase() === "datadog" ||
      i.slug.toLowerCase().includes("datadog"),
  );

  // t3: Filter drains referencing Datadog
  const datadogIds = new Set(datadogIntegrations.map((i) => i.id));
  const datadogDrains = drainList.filter(
    (d) =>
      d.url.toLowerCase().includes("datadog") ||
      (d.integrationConfigurationId !== null &&
        datadogIds.has(d.integrationConfigurationId)),
  );

  // t4: Compute conflict check
  const conflictCheck = computeConflictCheck(datadogDrains, datadogIntegrations);

  // t5: Enrich post-creation state
  const postCreationState = derivePostCreationState(singleDrainRaw);

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");

  const intSection = buildIntegrationsSection(datadogIntegrations, maxResults);
  const { csv: drainSection, shown: shownDrains } = buildDrainsSection(
    drainList,
    maxResults,
  );
  const conflictSection = buildConflictSection(conflictCheck);
  const postSection = buildPostCreationSection(postCreationState);

  const contextLine = `Checked ${drainList.length} existing drains and ${datadogIntegrations.length} Datadog integration configurations for team ${params.team_id}`;

  const content = [
    contextLine,
    "",
    "## Datadog Integration Configurations",
    intSection,
    "",
    "## Existing Log Drains",
    drainSection,
    "",
    "## Duplicate Drain Check",
    conflictSection,
    "",
    "## Post-Creation Verification",
    postSection,
  ].join("\n");

  const total = Math.max(drainList.length, 1);
  const shown = shownDrains.length;
  const { content: trimmed, pagination } = enforceTokenBudget(
    content,
    budget,
    total,
    shown,
    0,
  );

  // Step 4: Hints
  const hints: string[] = [
    "Use the Integration ID from the 'Datadog Integration Configurations' table as integrationConfigurationId when calling POST /v1/log-drains to create the new drain",
    "Valid log drain sources are: build, edge, external, firewall, lambda, static",
    "After creating the drain, re-run this tool with the new drain ID as drain_id to verify post-creation state",
  ];

  if (conflictCheck.hasDuplicate) {
    hints.push(
      `${conflictCheck.conflictingDrainIds.length} existing drain(s) already reference Datadog — review before creating a new drain to avoid duplicate log ingestion: ${conflictCheck.conflictingDrainIds.join(", ")}`,
    );
  }

  if (datadogIntegrations.length === 0) {
    hints.push(
      "No Datadog integration configuration found for this team — install the Datadog integration from the Vercel Marketplace before creating a log drain",
    );
  }

  if (postCreationState !== null && postCreationState.status === "enabled") {
    hints.push(
      `Log drain ${postCreationState.id} is active and streaming logs to ${postCreationState.url}`,
    );
  }

  if (postCreationState !== null && postCreationState.status !== "enabled") {
    hints.push(
      `Log drain ${postCreationState.id} has status '${postCreationState.status}' — verify Datadog endpoint availability if logs are not arriving`,
    );
  }

  return { content: trimmed, hints, pagination };
};

void LogDrainConfigPreflightInput;
