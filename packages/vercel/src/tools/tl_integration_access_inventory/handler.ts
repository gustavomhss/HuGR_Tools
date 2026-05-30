import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { IntegrationAccessInventoryInput } from "./schema.js";
import type {
  IntegrationAccessInventoryParams,
  IntegrationConfig,
  InstallationRecord,
  CorrelatedInventoryItem,
} from "./types.js";
import {
  formatCSV,
  enforceTokenBudget,
  getTokenBudget,
  getMaxResults,
} from "../../adapter/vercel-output.js";
import { noDataError, validateRequiredString, isVercelFeatureError, featureNotAvailableResult } from "../../adapter/vercel-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchIntegrations(
  ctx: ToolContext<VercelClient>,
  params: { team_id: string; limit: number },
): Promise<IntegrationConfig[]> {
  const queryParams: Record<string, string> = {
    teamId: params.team_id,
    limit: String(params.limit ?? 100),
    view: "account",
  };
  const response = await ctx.provider.get<
    { configurations?: IntegrationConfig[] } | IntegrationConfig[]
  >("/v1/integrations/configurations", queryParams);
  if (Array.isArray(response)) return response;
  return (response as { configurations?: IntegrationConfig[] }).configurations ?? [];
}

async function fetchInstallations(
  ctx: ToolContext<VercelClient>,
  params: { team_id: string; limit: number },
): Promise<InstallationRecord[]> {
  const queryParams: Record<string, string> = {
    teamId: params.team_id,
    limit: String(params.limit ?? 100),
  };
  const response = await ctx.provider.get<
    { installations?: InstallationRecord[] } | InstallationRecord[]
  >("/v1/installations", queryParams);
  if (Array.isArray(response)) return response;
  return (response as { installations?: InstallationRecord[] }).installations ?? [];
}

// ─── Derive helpers ──────────────────────────────────────────────

function deriveCreatedAt(ts: number): string {
  return new Date(ts).toISOString().split("T")[0] ?? String(ts);
}

function buildCorrelatedInventory(
  integrations: IntegrationConfig[],
  installationsByConfigId: Map<string, InstallationRecord[]>,
): CorrelatedInventoryItem[] {
  return integrations.map((integration) => {
    const linkedInstallations = installationsByConfigId.get(integration.id) ?? [];
    const billingStatuses =
      [...new Set(linkedInstallations.map((i) => i.billingStatus).filter(Boolean))].join(", ") ||
      "N/A";
    return {
      id: integration.id,
      slug: integration.slug,
      source: integration.source,
      teamId: integration.teamId,
      createdAt: integration.createdAt,
      linkedInstallations,
      hasInstallation: linkedInstallations.length > 0,
      installationCount: linkedInstallations.length,
      billingStatuses,
    };
  });
}

// ─── Handler ─────────────────────────────────────────────────────

export const integrationAccessInventoryHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<VercelClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as IntegrationAccessInventoryParams;
  validateRequiredString(params.team_id, "team_id");
  const limit = params.limit ?? 100;

  // ── Step 1: Fetch data ──────────────────────────────────────
  const [r1, r2] = await Promise.allSettled([
    fetchIntegrations(ctx, { team_id: params.team_id, limit }),
    fetchInstallations(ctx, { team_id: params.team_id, limit }),
  ]);

  if (r1.status === "rejected") {
    const featureMsg = isVercelFeatureError(r1.reason);
    if (featureMsg) return featureNotAvailableResult("Integration Access Inventory", featureMsg);
    throw noDataError("Integration", `team ${params.team_id}`);
  }

  const integrations = r1.value;
  const installations = r2.status === "fulfilled" ? r2.value : [];
  const installationsAvailable = r2.status === "fulfilled";

  if (integrations.length === 0) {
    return featureNotAvailableResult("Integration Access Inventory", `No integrations found for team ${params.team_id}. Install marketplace integrations via the Vercel dashboard to see them here.`);
  }

  // ── Step 2: Transform ───────────────────────────────────────
  // t3: Group installations by integrationConfigurationId
  const installationsByConfigId = new Map<string, InstallationRecord[]>();
  for (const inst of installations) {
    const key = inst.integrationConfigurationId;
    const existing = installationsByConfigId.get(key) ?? [];
    existing.push(inst);
    installationsByConfigId.set(key, existing);
  }

  // t4: JOIN correlatedInventory + t5: SORT by slug ASC
  const correlatedInventory = buildCorrelatedInventory(integrations, installationsByConfigId);
  const sortedInventory = [...correlatedInventory].sort((a, b) => a.slug.localeCompare(b.slug));

  // ── Step 3: Format output ───────────────────────────────────
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = sortedInventory.length;
  const shown = sortedInventory.slice(0, maxResults);

  const integrationCount = total;
  const linkedCount = sortedInventory.filter((i) => i.hasInstallation).length;
  const unlinkedCount = integrationCount - linkedCount;

  const contextLine = `Showing ${shown.length} of ${integrationCount} integrations (${linkedCount} with marketplace installations) for team ${params.team_id}`;

  const headers = ["Slug", "Integration ID", "Source", "Installations", "Billing Status", "Created At"];
  const rows: Record<string, string>[] = shown.map((item) => ({
    "Slug": item.slug,
    "Integration ID": item.id,
    "Source": item.source,
    "Installations": String(item.installationCount),
    "Billing Status": item.billingStatuses,
    "Created At": deriveCreatedAt(item.createdAt),
  }));

  const auditLines = [
    `Total Integrations: ${integrationCount}`,
    `Linked to Marketplace: ${linkedCount}`,
    `Unlinked: ${unlinkedCount}`,
    `Installation Data Available: ${installationsAvailable ? "yes" : "no"}`,
  ].join("\n");

  const content = [
    contextLine,
    "",
    "## Integration Access Inventory",
    "",
    formatCSV(headers, rows),
    "",
    "## Audit Summary",
    "",
    auditLines,
  ].join("\n");

  const { content: trimmed, pagination } = enforceTokenBudget(
    content,
    budget,
    total,
    shown.length,
    0,
  );

  // ── Step 4: Hints ───────────────────────────────────────────
  const hints: string[] = [
    "Integration source values: 'marketplace' = Vercel Marketplace OAuth app, 'git' = Git provider integration, 'custom' = custom OAuth app.",
    "For SOC 2/ISO 27001 evidence: export this inventory as the authoritative third-party access register, verifying each integration has a documented business justification and owner.",
    "integrationConfigurationId is the shared key linking Integration configurations to MarketplaceInstallation records.",
  ];

  if (unlinkedCount > 0) {
    hints.push(
      `${unlinkedCount} integration(s) have no marketplace installation — verify these are authorized configurations or identify and remove orphaned OAuth apps.`,
    );
  }

  if (!installationsAvailable) {
    hints.push(
      "Marketplace installation data was unavailable — inventory shows integration configurations only. Re-run or check permissions on /v1/installations for full SOC 2 evidence.",
    );
  }

  return { content: trimmed, hints, pagination };
};

void IntegrationAccessInventoryInput;
