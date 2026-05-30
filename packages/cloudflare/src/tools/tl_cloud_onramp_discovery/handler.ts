import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import { CloudOnrampDiscoveryInput } from "./schema.js";
import type {
  CloudOnrampDiscoveryParams,
  SetupStep,
  AddressSpaceAnalysis,
  ProviderResponse,
  SetupResponse,
  CatalogSyncResponse,
  ResourceResponse,
  AddressSpaceResponse,
  PolicyResponse,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchProviders(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<ProviderResponse["result"]>> {
  return ctx.provider.get<ProviderResponse["result"]>(
    `/accounts/${accountId}/magic/cloud/providers`,
  );
}

async function fetchSetupRequirements(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  providerId: string,
): Promise<CloudflareResponse<SetupResponse["result"]>> {
  return ctx.provider.get<SetupResponse["result"]>(
    `/accounts/${accountId}/magic/cloud/providers/${providerId}/initial_setup`,
  );
}

async function fetchCatalogSyncs(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<CatalogSyncResponse["result"]>> {
  return ctx.provider.get<CatalogSyncResponse["result"]>(
    `/accounts/${accountId}/magic/cloud/catalog-syncs`,
  );
}

async function fetchResources(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<ResourceResponse["result"]>> {
  return ctx.provider.get<ResourceResponse["result"]>(
    `/accounts/${accountId}/magic/cloud/resources`,
  );
}

async function fetchAddressSpace(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<AddressSpaceResponse["result"]>> {
  return ctx.provider.get<AddressSpaceResponse["result"]>(
    `/accounts/${accountId}/magic/cloud/onramps/magic_wan_address_space`,
  );
}

async function fetchPolicies(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<PolicyResponse["result"]>> {
  return ctx.provider.get<PolicyResponse["result"]>(
    `/accounts/${accountId}/magic/cloud/catalog-syncs/prebuilt-policies`,
  );
}

// ─── CIDR helpers ────────────────────────────────────────────────

function cidrToRange(cidr: string): { start: number; end: number } | null {
  const parts = cidr.split("/");
  if (parts.length !== 2) return null;
  const ipParts = (parts[0] ?? "").split(".").map(Number);
  if (ipParts.length !== 4 || ipParts.some((n) => isNaN(n) || n < 0 || n > 255)) return null;
  const prefix = parseInt(parts[1] ?? "", 10);
  if (isNaN(prefix) || prefix < 0 || prefix > 32) return null;
  const ip = ((((ipParts[0] ?? 0) << 24) | ((ipParts[1] ?? 0) << 16) | ((ipParts[2] ?? 0) << 8) | (ipParts[3] ?? 0)) >>> 0);
  const mask = prefix === 0 ? 0 : ((~0 << (32 - prefix)) >>> 0);
  const start = (ip & mask) >>> 0;
  const end = (start | (~mask >>> 0)) >>> 0;
  return { start, end };
}

function cidrsOverlap(cidr1: string, cidr2: string): boolean {
  const r1 = cidrToRange(cidr1);
  const r2 = cidrToRange(cidr2);
  if (!r1 || !r2) return false;
  return r1.start <= r2.end && r2.start <= r1.end;
}

// ─── Transform helpers ───────────────────────────────────────────

function filterProviders(
  providers: ProviderResponse["result"],
  cloudType: string,
): ProviderResponse["result"] {
  const filtered = providers.filter(
    (p) => p.cloud_type.toLowerCase() === cloudType.toLowerCase(),
  );
  return filtered.length > 0 ? filtered : providers;
}

function filterSyncs(
  syncs: CatalogSyncResponse["result"],
  targetProviders: ProviderResponse["result"],
): CatalogSyncResponse["result"] {
  const idSet = new Set(targetProviders.map((p) => p.id));
  const filtered = idSet.size === 0 ? syncs : syncs.filter((s) => idSet.has(s.provider_id));
  return [...filtered].sort(
    (a, b) => new Date(b.last_sync_at).getTime() - new Date(a.last_sync_at).getTime(),
  );
}

function filterResources(
  resources: ResourceResponse["result"],
  cloudType: string,
  region: string | undefined,
): ResourceResponse["result"] {
  let filtered = resources.filter(
    (r) => r.cloud_type.toLowerCase() === cloudType.toLowerCase(),
  );
  if (region) {
    filtered = filtered.filter((r) => r.region.toLowerCase() === region.toLowerCase());
  }
  return filtered;
}

function filterPolicies(
  policies: PolicyResponse["result"],
  cloudType: string,
): PolicyResponse["result"] {
  return policies.filter(
    (p) => !p.cloud_type || p.cloud_type.toLowerCase() === cloudType.toLowerCase(),
  );
}

function computeAddressSpaceAnalysis(
  addrResult: AddressSpaceResponse["result"] | null,
  resources: ResourceResponse["result"],
): AddressSpaceAnalysis {
  const prefixes = addrResult?.prefixes ?? [];
  const allocatedCidrs = prefixes.filter((p) => p.allocated).map((p) => p.cidr);
  const availableRanges = addrResult?.available_ranges ?? [];
  const vpcCidrs = resources.map((r) => r.cidr).filter((c): c is string => Boolean(c));
  const conflicts: Array<{ vpc_cidr: string; conflicts_with: string }> = [];
  for (const vpcCidr of vpcCidrs) {
    for (const allocatedCidr of allocatedCidrs) {
      if (cidrsOverlap(vpcCidr, allocatedCidr)) {
        conflicts.push({ vpc_cidr: vpcCidr, conflicts_with: allocatedCidr });
      }
    }
  }
  return { allocated_cidrs: allocatedCidrs, available_ranges: availableRanges, vpc_cidrs: vpcCidrs, conflicts, conflict_count: conflicts.length };
}

// ─── Format section helpers ──────────────────────────────────────

function buildProvidersSection(providers: ProviderResponse["result"]): string {
  if (providers.length === 0) return "## Provider Registrations\nNo providers registered.";
  const maxRows = getMaxResults("concise");
  const shown = providers.slice(0, maxRows);
  const rows: Record<string, string>[] = shown.map((p) => ({
    "ID": p.id, "Name": p.name, "Cloud Type": p.cloud_type, "Status": p.status, "Created At": p.created_at,
  }));
  const csv = formatCSV(["ID", "Name", "Cloud Type", "Status", "Created At"], rows);
  return `## Provider Registrations\n${csv}`;
}

function buildSetupSection(steps: SetupStep[]): string {
  if (steps.length === 0) return "## Setup Requirements\nNo setup steps available.";
  const lines = steps.map((s) => {
    const status = s.completed ? "[COMPLETE]" : s.required ? "[INCOMPLETE - REQUIRED]" : "[INCOMPLETE]";
    return `- ${s.title}: ${s.description} ${status}`;
  });
  return `## Setup Requirements\n${lines.join("\n")}`;
}

function buildSyncsSection(syncs: CatalogSyncResponse["result"]): string {
  if (syncs.length === 0) return "## Catalog Sync Status\nNo catalog syncs found.";
  const maxRows = getMaxResults("concise");
  const shown = syncs.slice(0, maxRows);
  const rows: Record<string, string>[] = shown.map((s) => ({
    "ID": s.id, "Name": s.name, "Provider ID": s.provider_id, "Status": s.status,
    "Last Sync": s.last_sync_at, "Resources Discovered": String(s.resources_discovered),
  }));
  const csv = formatCSV(["ID", "Name", "Provider ID", "Status", "Last Sync", "Resources Discovered"], rows);
  return `## Catalog Sync Status\n${csv}`;
}

function buildResourcesSection(resources: ResourceResponse["result"]): string {
  if (resources.length === 0) return "## Discovered VPC Resources\nNo VPC resources discovered.";
  const maxRows = getMaxResults("concise");
  const shown = resources.slice(0, maxRows);
  const rows: Record<string, string>[] = shown.map((r) => ({
    "ID": r.id, "Name": r.name, "Type": r.type, "Region": r.region, "CIDR": r.cidr ?? "",
  }));
  const csv = formatCSV(["ID", "Name", "Type", "Region", "CIDR"], rows);
  return `## Discovered VPC Resources\n${csv}`;
}

function buildAddressSection(analysis: AddressSpaceAnalysis): string {
  const conflictsStr = analysis.conflicts.length === 0
    ? "none"
    : analysis.conflicts.map((c) => `${c.vpc_cidr} overlaps ${c.conflicts_with}`).join("; ");
  return [
    "## Address Space Analysis",
    `Allocated CIDRs: ${analysis.allocated_cidrs.join(", ") || "none"}`,
    `Available Ranges: ${analysis.available_ranges.join(", ") || "none"}`,
    `VPC CIDRs: ${analysis.vpc_cidrs.join(", ") || "none"}`,
    `Conflicts: ${conflictsStr}`,
    `Conflict Count: ${analysis.conflict_count}`,
  ].join("\n");
}

function buildPoliciesSection(policies: PolicyResponse["result"]): string {
  if (policies.length === 0) return "## Applicable Security Policies\nNo applicable security policies found.";
  const maxRows = getMaxResults("concise");
  const shown = policies.slice(0, maxRows);
  const rows: Record<string, string>[] = shown.map((p) => ({
    "ID": p.id, "Name": p.name, "Description": p.description,
    "Resource Types": (p.resource_types ?? []).join(", "),
  }));
  const csv = formatCSV(["ID", "Name", "Description", "Resource Types"], rows);
  return `## Applicable Security Policies\n${csv}`;
}

function buildHints(
  setupSteps: SetupStep[],
  syncs: CatalogSyncResponse["result"],
  resources: ResourceResponse["result"],
  addressSpace: AddressSpaceAnalysis,
  cloudType: string,
  degraded: string[],
): string[] {
  const hints: string[] = [
    "On-ramp address space planning requires non-overlapping CIDRs between VPC resources and existing Magic WAN allocations.",
    "Catalog sync status reflects the last discovery run; trigger a refresh via catalog-syncs/{sync_id}/refresh if data appears stale.",
    "Provider initial setup steps must be completed before catalog sync can be configured and resources discovered.",
    "Prebuilt security policies can be applied during on-ramp configuration to enforce a consistent network security posture.",
  ];
  if (addressSpace.conflict_count > 0) {
    hints.push(
      `${addressSpace.conflict_count} CIDR conflicts detected between discovered VPC resources and existing Magic WAN address space. Resolve address conflicts before creating on-ramp configurations.`,
    );
  }
  if (setupSteps.some((s) => s.required && !s.completed)) {
    hints.push("Provider setup has incomplete required steps. Complete all required setup steps before configuring catalog sync.");
  }
  if (syncs.length === 0) {
    hints.push("No catalog syncs found for the target provider. Create a catalog sync to enable automated resource discovery.");
  }
  if (resources.length === 0) {
    hints.push(`No VPC resources discovered for ${cloudType}. Verify catalog sync is configured and has completed at least one successful run.`);
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const cloudOnrampDiscoveryHandler = async (
  rawParams: CloudOnrampDiscoveryParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as CloudOnrampDiscoveryParams;

  // ── Step 1: Phase 1 — parallel independent calls (c1, c3, c4, c5, c6) ──
  const [r1, r3, r4, r5, r6] = await Promise.allSettled([
    fetchProviders(ctx, params.account_id),
    fetchCatalogSyncs(ctx, params.account_id),
    fetchResources(ctx, params.account_id),
    fetchAddressSpace(ctx, params.account_id),
    fetchPolicies(ctx, params.account_id),
  ]);

  if (r1.status === "rejected") throw r1.reason as Error;
  const allProviders = r1.value.result ?? [];

  // ── Step 2: Phase 2 — c2 depends on c1 (resolve provider_id) ──
  const resolvedProviderId =
    params.provider_id ??
    allProviders.find((p) => p.cloud_type.toLowerCase() === params.cloud_provider_type.toLowerCase())?.id;

  let r2: PromiseSettledResult<CloudflareResponse<SetupResponse["result"]>>;
  if (resolvedProviderId) {
    [r2] = await Promise.allSettled([
      fetchSetupRequirements(ctx, params.account_id, resolvedProviderId),
    ]);
  } else {
    r2 = { status: "fulfilled", value: { success: true, errors: [], messages: [], result: { steps: [] as SetupStep[] } } };
  }

  const degraded: string[] = [];
  if (r2.status === "rejected") degraded.push("SetupRequirements");
  if (r3.status === "rejected") degraded.push("CatalogSync");
  if (r4.status === "rejected") degraded.push("Resource");
  if (r5.status === "rejected") degraded.push("AddressSpace");
  if (r6.status === "rejected") degraded.push("Policy");

  // ── Step 3: Transform (t1–t6) ────────────────────────────────
  const targetProviders = filterProviders(allProviders, params.cloud_provider_type);
  const setupSteps = r2.status === "fulfilled" ? (r2.value.result?.steps ?? []) : [];
  const relevantSyncs = filterSyncs(
    r3.status === "fulfilled" ? (r3.value.result ?? []) : [],
    targetProviders,
  );
  const targetResources = filterResources(
    r4.status === "fulfilled" ? (r4.value.result ?? []) : [],
    params.cloud_provider_type,
    params.region,
  );
  const addressSpace = computeAddressSpaceAnalysis(
    r5.status === "fulfilled" ? r5.value.result : null,
    targetResources,
  );
  const applicablePolicies = filterPolicies(
    r6.status === "fulfilled" ? (r6.value.result ?? []) : [],
    params.cloud_provider_type,
  );

  // ── Step 4: Format output ────────────────────────────────────
  const contextLine = `Cloud integration baseline for ${params.cloud_provider_type}: ${targetProviders.length} providers, ${targetResources.length} VPC resources, ${addressSpace.conflict_count} address conflicts, ${applicablePolicies.length} applicable policies`;

  const sections: string[] = [
    buildProvidersSection(targetProviders),
    buildSetupSection(setupSteps),
    buildSyncsSection(relevantSyncs),
    buildResourcesSection(targetResources),
    buildAddressSection(addressSpace),
    buildPoliciesSection(applicablePolicies),
  ];

  const content = `${contextLine}\n\n${sections.join("\n\n")}`;
  const budget = getTokenBudget("concise", ctx.env);
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, targetResources.length, targetResources.length, 0,
  );

  // ── Step 5: Hints ────────────────────────────────────────────
  const hints = buildHints(
    setupSteps, relevantSyncs, targetResources, addressSpace,
    params.cloud_provider_type, degraded,
  );

  return { content: trimmed, hints, pagination };
};

// suppress unused import warning for schema validation reference
void CloudOnrampDiscoveryInput;
