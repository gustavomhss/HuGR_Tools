import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";
import { SiteOnboardingAssessmentInput } from "./schema.js";
import type { SiteOnboardingAssessmentParams } from "./types.js";
import type {
  SiteApiItem,
  ConnectorApiItem,
  RouteApiItem,
  InterconnectApiItem,
  PrefixApiItem,
  AvailablePrefixItem,
  SiteDesignBaseline,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget } from "../../adapter/cloudflare-output.js";

// ─── Fetch helpers ────────────────────────────────────────────

async function fetchSites(ctx: ToolContext<CloudflareClient>, accountId: string): Promise<CloudflareResponse<SiteApiItem[]>> {
  return ctx.provider.get<SiteApiItem[]>(`/accounts/${accountId}/magic/sites`);
}

async function fetchConnectors(ctx: ToolContext<CloudflareClient>, accountId: string): Promise<CloudflareResponse<ConnectorApiItem[]>> {
  return ctx.provider.get<ConnectorApiItem[]>(`/accounts/${accountId}/magic/connectors`);
}

async function fetchRoutes(ctx: ToolContext<CloudflareClient>, accountId: string): Promise<CloudflareResponse<RouteApiItem[]>> {
  return ctx.provider.get<RouteApiItem[]>(`/accounts/${accountId}/magic/routes`);
}

async function fetchInterconnects(ctx: ToolContext<CloudflareClient>, accountId: string): Promise<CloudflareResponse<InterconnectApiItem[]>> {
  return ctx.provider.get<InterconnectApiItem[]>(`/accounts/${accountId}/cni/interconnects`);
}

async function fetchPrefixes(ctx: ToolContext<CloudflareClient>, accountId: string): Promise<CloudflareResponse<PrefixApiItem[]>> {
  return ctx.provider.get<PrefixApiItem[]>(`/accounts/${accountId}/addressing/prefixes`);
}

interface AccountResult {
  id: string;
  name: string;
  settings: Record<string, unknown>;
}

async function fetchAccount(ctx: ToolContext<CloudflareClient>, accountId: string): Promise<CloudflareResponse<AccountResult | null>> {
  return ctx.provider.get<AccountResult | null>(`/accounts/${accountId}`);
}

// ─── Filter helpers ───────────────────────────────────────────

function filterSites(sites: SiteApiItem[], nameFilter: string | null): SiteApiItem[] {
  if (!nameFilter) return sites;
  const lower = nameFilter.toLowerCase();
  return sites.filter((s) => s.name.toLowerCase().includes(lower));
}

function filterInterconnects(
  interconnects: InterconnectApiItem[],
  targetLocation: string,
): InterconnectApiItem[] {
  if (!targetLocation) return interconnects;
  const lower = targetLocation.toLowerCase();
  return interconnects.filter((i) => i.facility.toLowerCase().includes(lower));
}

// ─── Compute helpers ──────────────────────────────────────────

function computeUsedCidrs(routes: RouteApiItem[]): string[] {
  return Array.from(new Set(routes.map((r) => r.prefix))).sort();
}

function computeAvailablePrefixes(prefixes: PrefixApiItem[]): AvailablePrefixItem[] {
  return prefixes
    .filter((p) => p.delegated !== true)
    .map((p) => ({ cidr: p.cidr, advertised: p.advertised, approved: p.approved, description: p.description }))
    .sort((a, b) => a.cidr.localeCompare(b.cidr));
}

// ─── Output builders ─────────────────────────────────────────

function buildTopSections(b: SiteDesignBaseline): string[] {
  const p: string[] = [];
  p.push(
    "## Account Capacity",
    `Account ID: ${b.accountId}`,
    `Account Name: ${b.accountName}`,
    `Existing Sites: ${b.existingSiteCount}`,
    `Connectors: ${b.connectorCount}`,
    `Activated Connectors: ${b.activatedConnectorCount}`,
    `Routes: ${b.routeCount}`,
    `Interconnects at Target: ${b.targetedInterconnectCount}`,
    `Available Prefixes: ${b.availablePrefixCount}`,
    `Target Location: ${b.targetLocation}`,
    "",
  );
  p.push("## Existing Site Templates");
  if (b.existingSites.length > 0) {
    const rows: Record<string, string>[] = b.existingSites.map((s) => ({
      "Name": s.name,
      "Description": s.description || "",
      "HA Mode": String(s.ha_mode),
      "Connector ID": s.connector?.id || "",
      "Lat/Lon": `${s.location?.lat ?? ""},${s.location?.lon ?? ""}`,
    }));
    p.push(formatCSV(["Name", "Description", "HA Mode", "Connector ID", "Lat/Lon"], rows));
  } else {
    p.push("No existing sites.");
  }
  p.push("");
  p.push("## Available Connectors");
  if (b.connectors.length > 0) {
    const rows: Record<string, string>[] = b.connectors.map((c) => ({
      "ID": c.id,
      "Name": c.name,
      "Activated": String(c.activated),
      "Serial Number": c.device?.serial_number || "",
      "Firmware Version": c.device?.firmware_version || "",
    }));
    p.push(formatCSV(["ID", "Name", "Activated", "Serial Number", "Firmware Version"], rows));
  } else {
    p.push("No connectors.");
  }
  p.push("");
  return p;
}

function buildBottomSections(b: SiteDesignBaseline): string[] {
  const p: string[] = [];
  p.push("## Current Route Table");
  if (b.routeTable.length > 0) {
    const rows: Record<string, string>[] = b.routeTable.map((r) => ({
      "Prefix": r.prefix,
      "Nexthop": r.nexthop,
      "Priority": String(r.priority),
      "Region": r.region || "",
      "Description": r.description || "",
    }));
    p.push(formatCSV(["Prefix", "Nexthop", "Priority", "Region", "Description"], rows));
  } else {
    p.push("No routes.");
  }
  p.push("");
  p.push("## Interconnects at Target Facility");
  if (b.targetedInterconnects.length > 0) {
    const rows: Record<string, string>[] = b.targetedInterconnects.map((i) => ({
      "ID": i.id,
      "Name": i.name,
      "Facility": i.facility,
      "Status": i.status,
      "Speed (Mbps)": String(i.speed),
    }));
    p.push(formatCSV(["ID", "Name", "Facility", "Status", "Speed (Mbps)"], rows));
  } else {
    p.push("No interconnects at target facility.");
  }
  p.push("");
  p.push("## Available IP Prefixes");
  if (b.availablePrefixes.length > 0) {
    const rows: Record<string, string>[] = b.availablePrefixes.map((pfx) => ({
      "CIDR": pfx.cidr,
      "Advertised": String(pfx.advertised),
      "Approved": pfx.approved,
      "Description": pfx.description || "",
    }));
    p.push(formatCSV(["CIDR", "Advertised", "Approved", "Description"], rows));
  } else {
    p.push("No available IP prefixes.");
  }
  return p;
}

function buildHints(baseline: SiteDesignBaseline, degraded: string[]): string[] {
  const hints: string[] = [
    "Route priorities are sorted ascending — lower number means higher priority; check for conflicts before assigning new prefixes",
    "Connectors with activated=false cannot be assigned to new sites — only activated connectors are eligible for deployment",
    "Overlapping CIDR prefixes in the route table will cause provisioning conflicts — verify new site subnets do not overlap with usedCidrs",
  ];
  if (baseline.existingSiteCount === 0) {
    hints.push("No existing sites found — this will be the first Magic Transit site provisioned on this account");
  }
  if (baseline.targetedInterconnectCount === 0) {
    hints.push(`No interconnects found at '${baseline.targetLocation}' — verify the facility name or check if interconnects need to be provisioned first`);
  }
  if (baseline.availablePrefixCount === 0) {
    hints.push("No BYOIP prefixes available — IP address space must be provisioned and approved before assigning to the new site");
  }
  if (baseline.activatedConnectorCount === 0) {
    hints.push(`No activated connectors available — all ${baseline.connectorCount} connectors are inactive and cannot be assigned to the new site`);
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────

export const siteOnboardingAssessmentHandler = async (
  params: SiteOnboardingAssessmentParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  void SiteOnboardingAssessmentInput;

  // Step 1: Fetch all 6 APIs in parallel (Tier C — always Promise.allSettled)
  const [r1, r2, r3, r4, r5, r6] = await Promise.allSettled([
    fetchSites(ctx, params.account_id),
    fetchConnectors(ctx, params.account_id),
    fetchRoutes(ctx, params.account_id),
    fetchInterconnects(ctx, params.account_id),
    fetchPrefixes(ctx, params.account_id),
    fetchAccount(ctx, params.account_id),
  ]);

  // Re-throw CRITICAL failures
  if (r1.status === "rejected") throw r1.reason as Error;
  if (r3.status === "rejected") throw r3.reason as Error;
  if (r5.status === "rejected") throw r5.reason as Error;

  // Degrade gracefully for ENRICHMENT failures
  const degraded: string[] = [];
  const connectorsResult = r2.status === "fulfilled" ? (r2.value.result ?? []) : [];
  if (r2.status === "rejected") degraded.push("Connectors");
  const interconnectsResult = r4.status === "fulfilled" ? (r4.value.result ?? []) : [];
  if (r4.status === "rejected") degraded.push("Interconnects");
  const accountResult = r6.status === "fulfilled" ? r6.value.result : null;
  if (r6.status === "rejected") degraded.push("Account");

  // Step 2: Transform (t1–t9)
  const existingSites: SiteApiItem[] = r1.value.result ?? [];
  const connectors: ConnectorApiItem[] = connectorsResult;
  const routeTable: RouteApiItem[] = [...(r3.value.result ?? [])].sort((a, b) => a.priority - b.priority);
  const allInterconnects: InterconnectApiItem[] = interconnectsResult;
  const targetedInterconnects = filterInterconnects(allInterconnects, params.target_location);
  const filteredSites = filterSites(existingSites, params.site_name_filter ?? null);
  const usedCidrs = computeUsedCidrs(routeTable);
  const availablePrefixes = computeAvailablePrefixes(r5.value.result ?? []);

  const baseline: SiteDesignBaseline = {
    accountId: accountResult?.id ?? params.account_id,
    accountName: accountResult?.name ?? "Unknown",
    accountSettings: (accountResult?.settings as Record<string, unknown>) ?? {},
    existingSites: filteredSites,
    existingSiteCount: filteredSites.length,
    connectors,
    connectorCount: connectors.length,
    activatedConnectorCount: connectors.filter((c) => c.activated).length,
    routeTable,
    routeCount: routeTable.length,
    usedCidrs,
    targetedInterconnects,
    targetedInterconnectCount: targetedInterconnects.length,
    availablePrefixes,
    availablePrefixCount: availablePrefixes.length,
    targetLocation: params.target_location,
  };

  // Step 3: Format output
  const contextLine = `Site planning assessment for ${baseline.targetLocation} — account: ${baseline.accountName} | ${baseline.existingSiteCount} existing sites | ${baseline.connectorCount} connectors | ${baseline.routeCount} routes | ${baseline.targetedInterconnectCount} interconnects at target facility | ${baseline.availablePrefixCount} available prefixes`;
  const sections = [...buildTopSections(baseline), ...buildBottomSections(baseline)].join("\n");
  const content = `${contextLine}\n\n${sections}`;

  const budget = getTokenBudget("concise", ctx.env);
  const totalRows = baseline.existingSiteCount + baseline.connectorCount + baseline.routeCount
    + baseline.targetedInterconnectCount + baseline.availablePrefixCount;
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, totalRows, totalRows, 0);

  // Step 4: Hints
  const hints = buildHints(baseline, degraded);

  return { content: trimmed, hints, pagination };
};
