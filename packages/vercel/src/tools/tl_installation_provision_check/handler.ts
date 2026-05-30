import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { InstallationProvisionCheckInput } from "./schema.js";
import type {
  InstallationProvisionCheckParams,
  InstallationMeta,
  InstallationResource,
  SiblingInstallationItem,
  ProvisionVerdict,
} from "./types.js";
import {
  formatCSV,
  enforceTokenBudget,
  getTokenBudget,
  getMaxResults,
} from "../../adapter/vercel-output.js";
import { noDataError, validateRequiredString, isVercelFeatureError, featureNotAvailableResult } from "../../adapter/vercel-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchInstallation(
  ctx: ToolContext<VercelClient>,
  params: InstallationProvisionCheckParams,
): Promise<InstallationMeta> {
  // /v1/installations/{id} only supports PATCH — use /account for GET
  const queryParams: Record<string, string> = {};
  if (params.team_id) queryParams["teamId"] = params.team_id;
  return ctx.provider.get<InstallationMeta>(
    `/v1/installations/${params.integration_configuration_id}/account`,
    queryParams,
  );
}

async function fetchResources(
  ctx: ToolContext<VercelClient>,
  params: InstallationProvisionCheckParams,
): Promise<{ resources: InstallationResource[] }> {
  const queryParams: Record<string, string> = {};
  if (params.team_id) queryParams["teamId"] = params.team_id;
  return ctx.provider.get<{ resources: InstallationResource[] }>(
    `/v1/installations/${params.integration_configuration_id}/resources`,
    queryParams,
  );
}

async function fetchInstallations(
  ctx: ToolContext<VercelClient>,
  params: InstallationProvisionCheckParams,
): Promise<{ installations: SiblingInstallationItem[] }> {
  // No /v1/installations list endpoint — use /v1/integrations/configurations
  const queryParams: Record<string, string> = { view: "account" };
  if (params.team_id) queryParams["teamId"] = params.team_id;
  const raw = await ctx.provider.get<SiblingInstallationItem[]>(
    `/v1/integrations/configurations`,
    queryParams,
  );
  return { installations: Array.isArray(raw) ? raw : [] };
}

// ─── Compute helpers ──────────────────────────────────────────────

function computeProvisionVerdict(
  meta: InstallationMeta,
  activeResources: InstallationResource[],
): ProvisionVerdict {
  const isDuplicate = activeResources.length > 0;
  const isBillingActive = meta.billingStatus === "active";
  const canProvision = !isDuplicate && isBillingActive;
  const verdict = isDuplicate
    ? "BLOCKED_DUPLICATE"
    : !isBillingActive
      ? "BLOCKED_BILLING"
      : "READY";
  return { isDuplicate, isBillingActive, canProvision, verdict, activeResourceCount: activeResources.length };
}

// ─── Output helpers ───────────────────────────────────────────────

function buildContent(
  params: InstallationProvisionCheckParams,
  meta: InstallationMeta,
  activeResources: InstallationResource[],
  verdict: ProvisionVerdict,
  siblings: SiblingInstallationItem[],
  maxResults: number,
): string {
  const contextLine = `Provision check for installation ${params.integration_configuration_id} — verdict: ${verdict.verdict}`;

  const statusSection = [
    `## Installation Status`,
    `ID: ${meta.id}`,
    `Integration Configuration ID: ${meta.integrationConfigurationId}`,
    `Team ID: ${meta.teamId}`,
    `Slug: ${meta.slug}`,
    `Billing Status: ${meta.billingStatus}`,
    `Owner ID: ${meta.ownerId}`,
    `Created At: ${meta.createdAt}`,
  ].join("\n");

  const resourceHeaders = ["ID", "Name", "Type", "Status", "Created At"];
  const shownResources = activeResources.slice(0, maxResults);
  const resourceRows: Record<string, string>[] = shownResources.map((r) => ({
    "ID": r.id,
    "Name": r.name,
    "Type": r.type,
    "Status": r.status,
    "Created At": r.createdAt,
  }));
  const resourceBody = activeResources.length === 0
    ? "No active resources found."
    : formatCSV(resourceHeaders, resourceRows);
  const resourceSection = `## Existing Resources\n${resourceBody}`;

  const verdictSection = [
    `## Provision Verdict`,
    `Verdict: ${verdict.verdict}`,
    `Can Provision: ${String(verdict.canProvision)}`,
    `Is Duplicate: ${String(verdict.isDuplicate)}`,
    `Is Billing Active: ${String(verdict.isBillingActive)}`,
    `Active Resource Count: ${String(verdict.activeResourceCount)}`,
  ].join("\n");

  const siblingHeaders = ["ID", "Integration Configuration ID", "Slug", "Billing Status"];
  const shownSiblings = siblings.slice(0, maxResults);
  const siblingRows: Record<string, string>[] = shownSiblings.map((s) => ({
    "ID": s.id,
    "Integration Configuration ID": s.integrationConfigurationId,
    "Slug": s.slug,
    "Billing Status": s.billingStatus,
  }));
  const siblingBody = siblings.length === 0
    ? "No sibling installations found."
    : formatCSV(siblingHeaders, siblingRows);
  const siblingSection = `## Sibling Installations\n${siblingBody}`;

  return [contextLine, statusSection, resourceSection, verdictSection, siblingSection].join("\n\n");
}

function buildHints(
  meta: InstallationMeta,
  verdict: ProvisionVerdict,
  siblings: SiblingInstallationItem[],
  degraded: string[],
): string[] {
  const hints: string[] = [
    "The 30-second Vercel callback window requires immediate action after the check; do not delay after receiving a READY verdict",
    "Billing status 'active' is required before creating new resources; contact the billing team if status is not active",
    "Duplicate resources are identified by status !== 'deleted' AND status !== 'removed'; already-deleted resources do not block provisioning",
  ];
  if (verdict.isDuplicate) {
    hints.push(
      `${verdict.activeResourceCount} resource(s) already provisioned for this installation; creating another would cause duplicates — skip provisioning and return the existing resource ID`,
    );
  }
  if (!verdict.isBillingActive) {
    hints.push(
      `Billing is not active (current status: ${meta.billingStatus}); resource provisioning will be rejected by Vercel — resolve billing before retrying`,
    );
  }
  if (verdict.canProvision) {
    hints.push("Installation is ready for resource provisioning — proceed within the 30-second callback window");
  }
  if (siblings.length > 0) {
    hints.push(
      `${siblings.length} sibling installation(s) found with the same provider slug — verify this is the correct target installation before provisioning`,
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ──────────────────────────────────────────────────────

export const installationProvisionCheckHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<VercelClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as InstallationProvisionCheckParams;
  validateRequiredString(params.integration_configuration_id, "integration_configuration_id");

  // Step 1: Fetch installation (CRITICAL, sequential)
  let installationMeta: InstallationMeta;
  try {
    installationMeta = await fetchInstallation(ctx, params);
  } catch (err) {
    const featureMsg = isVercelFeatureError(err);
    if (featureMsg) return featureNotAvailableResult("Installation Provision Check", featureMsg);
    throw err;
  }
  if (!installationMeta?.id) {
    return featureNotAvailableResult("Installation Provision Check", `No marketplace installation found for configuration ${params.integration_configuration_id}. Verify the integration is installed on your team.`);
  }

  // Step 2: Fetch resources (CRITICAL) + installations (ENRICHMENT) in parallel
  const [r2, r3] = await Promise.allSettled([
    fetchResources(ctx, params),
    fetchInstallations(ctx, params),
  ]);

  if (r2.status === "rejected") {
    const featureMsg = isVercelFeatureError(r2.reason);
    if (featureMsg) return featureNotAvailableResult("Installation Provision Check", featureMsg);
    throw r2.reason as Error;
  }

  const degraded: string[] = [];
  const installationsResponse = r3.status === "fulfilled" ? r3.value : null;
  if (r3.status === "rejected") degraded.push("Sibling Installations");

  // Step 3: Transform (t2, t3, t4)
  const rawResources = r2.value.resources ?? [];
  const activeResources = rawResources.filter(
    (r) => r.status !== "deleted" && r.status !== "removed",
  );
  const provisionVerdict = computeProvisionVerdict(installationMeta, activeResources);
  const allInstallations = installationsResponse?.installations ?? [];
  const siblingInstallations = allInstallations.filter(
    (inst) =>
      inst.slug === installationMeta.slug &&
      inst.integrationConfigurationId !== params.integration_configuration_id,
  );

  // Step 4: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const content = buildContent(params, installationMeta, activeResources, provisionVerdict, siblingInstallations, maxResults);
  const total = activeResources.length;
  const shown = Math.min(total, maxResults);
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shown, 0);

  // Step 5: Hints
  const hints = buildHints(installationMeta, provisionVerdict, siblingInstallations, degraded);

  return { content: trimmed, hints, pagination };
};

void InstallationProvisionCheckInput;
