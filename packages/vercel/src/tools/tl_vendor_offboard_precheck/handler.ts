import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { VendorOffboardPrecheckInput } from "./schema.js";
import type {
  VendorOffboardPrecheckParams,
  IntegrationConfig,
  LogDrainItem,
  InstallationItem,
  DeletionStep,
} from "./types.js";
import {
  formatCSV,
  enforceTokenBudget,
  getTokenBudget,
  getMaxResults,
} from "../../adapter/vercel-output.js";
import { noDataError, validateRequiredString, isVercelFeatureError, featureNotAvailableResult } from "../../adapter/vercel-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchIntegrationConfig(
  ctx: ToolContext<VercelClient>,
  params: Pick<VendorOffboardPrecheckParams, "integration_configuration_id" | "team_id">,
): Promise<IntegrationConfig> {
  const queryParams: Record<string, string> = {};
  if (params.team_id) queryParams["teamId"] = params.team_id;
  return ctx.provider.get<IntegrationConfig>(
    `/v1/integrations/configuration/${params.integration_configuration_id}`,
    queryParams,
  );
}

async function fetchLogDrains(
  ctx: ToolContext<VercelClient>,
  teamId: string | undefined,
): Promise<{ drains: LogDrainItem[] }> {
  const queryParams: Record<string, string> = {};
  if (teamId) queryParams["teamId"] = teamId;
  return ctx.provider.get<{ drains: LogDrainItem[] }>("/v1/log-drains", queryParams);
}

async function fetchIntegrationLogDrains(
  ctx: ToolContext<VercelClient>,
  teamId: string | undefined,
): Promise<{ drains: LogDrainItem[] }> {
  // /v1/integrations/log-drains does not exist — use /v2/integrations/log-drains
  const queryParams: Record<string, string> = {};
  if (teamId) queryParams["teamId"] = teamId;
  const raw = await ctx.provider.get<LogDrainItem[] | { drains: LogDrainItem[] }>(
    "/v2/integrations/log-drains",
    queryParams,
  );
  if (Array.isArray(raw)) return { drains: raw };
  return { drains: raw.drains ?? [] };
}

async function fetchInstallations(
  ctx: ToolContext<VercelClient>,
  teamId: string | undefined,
): Promise<{ installations: InstallationItem[] }> {
  // No /v1/installations list endpoint — use /v1/integrations/configurations
  const queryParams: Record<string, string> = { view: "account" };
  if (teamId) queryParams["teamId"] = teamId;
  const raw = await ctx.provider.get<InstallationItem[] | { installations: InstallationItem[] }>(
    "/v1/integrations/configurations",
    queryParams,
  );
  if (Array.isArray(raw)) return { installations: raw };
  return { installations: raw.installations ?? [] };
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeDeletionPlan(
  integration: IntegrationConfig,
  logDrains: LogDrainItem[],
  installations: InstallationItem[],
): DeletionStep[] {
  const plan: DeletionStep[] = [];
  let stepNum = 1;

  for (const drain of logDrains) {
    plan.push({
      step: stepNum++,
      entity: "LogDrain",
      id: drain.id,
      url: drain.url,
      status: drain.status,
      reason: "Remove log drain dependency before integration deletion",
      evidenceTimestamp: drain.createdAt,
    });
  }

  for (const inst of installations) {
    plan.push({
      step: stepNum++,
      entity: "MarketplaceInstallation",
      id: inst.id,
      slug: inst.slug,
      billingStatus: inst.billingStatus,
      reason: "Cancel marketplace installation before integration deletion",
      evidenceTimestamp: null,
    });
  }

  plan.push({
    step: stepNum,
    entity: "Integration",
    id: integration.id,
    slug: integration.slug,
    reason: "Delete integration configuration last after all dependencies removed",
    evidenceTimestamp: integration.createdAt,
  });

  return plan;
}

function buildContent(
  integration: IntegrationConfig,
  allLogDrains: LogDrainItem[],
  vendorInstallations: InstallationItem[],
  deletionPlan: DeletionStep[],
): string {
  const parts: string[] = [];

  // Integration Summary (KV_PAIRS)
  parts.push("## Integration Summary");
  parts.push(`ID: ${integration.id}`);
  parts.push(`Slug: ${integration.slug}`);
  parts.push(`Team ID: ${integration.teamId}`);
  parts.push(`Source: ${integration.source}`);
  parts.push(`Created At: ${new Date(integration.createdAt).toISOString()}`);

  // Log Drain Dependencies (TABLE)
  if (allLogDrains.length > 0) {
    parts.push("\n## Log Drain Dependencies");
    const ldHeaders = ["ID", "URL", "Sources", "Status", "Created At"];
    const ldRows: Record<string, string>[] = allLogDrains.map((d) => ({
      "ID": d.id,
      "URL": d.url,
      "Sources": d.sources.join(", "),
      "Status": d.status,
      "Created At": new Date(d.createdAt).toISOString(),
    }));
    parts.push(formatCSV(ldHeaders, ldRows));
  }

  // Marketplace Installations (TABLE)
  if (vendorInstallations.length > 0) {
    parts.push("\n## Marketplace Installations");
    const instHeaders = ["ID", "Slug", "Billing Status"];
    const instRows: Record<string, string>[] = vendorInstallations.map((i) => ({
      "ID": i.id,
      "Slug": i.slug,
      "Billing Status": i.billingStatus,
    }));
    parts.push(formatCSV(instHeaders, instRows));
  }

  // Ordered Deletion Plan (LIST)
  parts.push("\n## Ordered Deletion Plan");
  for (const s of deletionPlan) {
    let line = `${s.step}. [${s.entity}] ${s.id}`;
    if (s.url) line += ` (${s.url})`;
    if (s.status) line += ` [${s.status}]`;
    if (s.slug) line += ` (slug: ${s.slug})`;
    if (s.billingStatus) line += ` [billing: ${s.billingStatus}]`;
    line += ` — ${s.reason}`;
    if (s.evidenceTimestamp !== null) {
      line += ` (evidence: ${new Date(s.evidenceTimestamp).toISOString()})`;
    }
    parts.push(line);
  }

  return parts.join("\n");
}

// ─── Handler ─────────────────────────────────────────────────────

export const vendorOffboardPrecheckHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<VercelClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as VendorOffboardPrecheckParams;
  validateRequiredString(params.integration_configuration_id, "integration_configuration_id");

  // Step 1: Fetch integration config (CRITICAL, sequential)
  let integrationConfig: IntegrationConfig;
  try {
    integrationConfig = await fetchIntegrationConfig(ctx, params);
  } catch (err) {
    const featureMsg = isVercelFeatureError(err);
    if (featureMsg) return featureNotAvailableResult("Vendor Offboard Precheck", featureMsg);
    throw err;
  }
  if (!integrationConfig || !integrationConfig.id) {
    return featureNotAvailableResult("Vendor Offboard Precheck", `Integration configuration '${params.integration_configuration_id}' not found. Verify the ID exists in your team.`);
  }

  // Step 2: Fetch remaining data in parallel (c2, c3, c4 all depend on c1)
  const [r2, r3, r4] = await Promise.allSettled([
    fetchLogDrains(ctx, params.team_id),
    fetchIntegrationLogDrains(ctx, params.team_id),
    fetchInstallations(ctx, params.team_id),
  ]);

  const degraded: string[] = [];

  // t2: self log drains (c2 — CRITICAL, degrade gracefully on failure)
  const selfDrainsRaw = r2.status === "fulfilled" ? (r2.value.drains ?? []) : [];
  if (r2.status === "rejected") degraded.push("LogDrain");

  // t3: integration log drains (c3 — ENRICHMENT, failure is graceful)
  const integrationDrainsRaw = r3.status === "fulfilled" ? (r3.value.drains ?? []) : [];

  // t4: filter by configId, merge, deduplicate by id, sort by createdAt ASC
  const configId = params.integration_configuration_id;
  const selfDrains = selfDrainsRaw.filter((d) => d.integrationConfigurationId === configId);
  const integrationDrains = integrationDrainsRaw.filter(
    (d) => d.integrationConfigurationId === configId,
  );
  const seen = new Set<string>();
  const allLogDrains = [...selfDrains, ...integrationDrains]
    .filter((d) => { if (seen.has(d.id)) return false; seen.add(d.id); return true; })
    .sort((a, b) => a.createdAt - b.createdAt);

  // t5: filter installations by configId (c4 — CRITICAL, degrade gracefully on failure)
  const installationsRaw = r4.status === "fulfilled" ? (r4.value.installations ?? []) : [];
  if (r4.status === "rejected") degraded.push("MarketplaceInstallation");
  const vendorInstallations = installationsRaw.filter(
    (i) => i.integrationConfigurationId === configId,
  );

  // t6: build ordered deletion plan
  const deletionPlan = computeDeletionPlan(integrationConfig, allLogDrains, vendorInstallations);

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const contextLine =
    `Vendor offboard pre-check for ${integrationConfig.slug}: ` +
    `${allLogDrains.length} log drain(s), ${vendorInstallations.length} installation(s) pending deletion`;
  const rawContent = `${contextLine}\n\n${buildContent(integrationConfig, allLogDrains, vendorInstallations, deletionPlan)}`;

  const total = deletionPlan.length;
  const shown = Math.min(total, maxResults);
  const { content: trimmed, pagination } = enforceTokenBudget(rawContent, budget, total, shown, 0);

  // Step 4: Hints
  const hints: string[] = [
    "Log drains must be deleted before the integration configuration to avoid orphaned endpoints that continue attempting delivery.",
    "Marketplace installations may have active billing periods; cancel or finalize billing before deletion to avoid unexpected charges.",
    "Integration configuration deletion is irreversible and removes all associated OAuth credentials and project links.",
  ];

  if (allLogDrains.length > 0) {
    hints.push(
      `${allLogDrains.length} log drain(s) will stop streaming data upon vendor removal. Verify replacement drains are provisioned before proceeding.`,
    );
  }

  if (vendorInstallations.some((i) => i.billingStatus === "open")) {
    hints.push(
      "One or more marketplace installations have an open billing period. Submit or cancel billing before deleting the installation to avoid revenue impact.",
    );
  }

  if (allLogDrains.length === 0 && vendorInstallations.length === 0) {
    hints.push(
      "No active dependencies found. Integration configuration can be safely deleted as the sole step.",
    );
  }

  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};

void VendorOffboardPrecheckInput;
