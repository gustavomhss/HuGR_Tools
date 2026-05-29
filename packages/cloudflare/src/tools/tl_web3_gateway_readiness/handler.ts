import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import { Web3GatewayReadinessInput } from "./schema.js";
import type {
  Web3GatewayReadinessParams,
  ZoneInfo,
  HostnameStatus,
  ContentListConfig,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";

// ─── Internal API response types ─────────────────────────────────

interface Web3HostnameListItem {
  id: string;
  name: string;
  description: string;
  status: string;
  dnslink: string | null;
  created_on: string;
  modified_on: string;
}

interface ZonePlan {
  id: string;
  name: string;
}

interface ZoneResult {
  id: string;
  name: string;
  status: string;
  name_servers: string[];
  original_name_servers: string[];
  plan?: ZonePlan;
  created_on: string;
  modified_on: string;
}

interface Web3HostnameDetailResult {
  id: string;
  name: string;
  description: string;
  status: string;
  dnslink: string | null;
  error: string | null;
  created_on: string;
  modified_on: string;
}

interface ContentListResult {
  action: string;
}

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchWeb3Hostnames(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<CloudflareResponse<Web3HostnameListItem[]>> {
  return ctx.provider.get<Web3HostnameListItem[]>(`/zones/${zoneId}/web3/hostnames`);
}

async function fetchZone(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<CloudflareResponse<ZoneResult>> {
  return ctx.provider.get<ZoneResult>(`/zones/${zoneId}`);
}

async function fetchWeb3Hostname(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
  identifier: string,
): Promise<CloudflareResponse<Web3HostnameDetailResult>> {
  return ctx.provider.get<Web3HostnameDetailResult>(
    `/zones/${zoneId}/web3/hostnames/${identifier}`,
  );
}

async function fetchContentList(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
  identifier: string,
): Promise<CloudflareResponse<ContentListResult>> {
  return ctx.provider.get<ContentListResult>(
    `/zones/${zoneId}/web3/hostnames/${identifier}/ipfs_universal_path/content_list`,
  );
}

// ─── Derive helpers ──────────────────────────────────────────────

function buildHostnameStatus(
  hostname: string,
  targetFound: boolean,
  targetIdentifier: string | null,
  c3: CloudflareResponse<Web3HostnameDetailResult> | null,
): HostnameStatus {
  if (!targetFound) {
    return {
      found: false,
      id: null,
      name: hostname,
      status: "not_configured",
      dnslink: null,
      error: null,
      created_on: null,
    };
  }
  if (!c3 || !c3.success) {
    return {
      found: true,
      id: targetIdentifier,
      name: hostname,
      status: "unknown",
      dnslink: null,
      error: "Details unavailable",
      created_on: null,
    };
  }
  const r = c3.result;
  return {
    found: true,
    id: r.id,
    name: r.name,
    status: r.status,
    dnslink: r.dnslink ?? null,
    error: r.error ?? null,
    created_on: r.created_on,
  };
}

function buildContentListConfig(c4: CloudflareResponse<ContentListResult> | null): ContentListConfig {
  if (!c4 || !c4.success || !c4.result) {
    return { configured: false, action: null };
  }
  return { configured: true, action: c4.result.action };
}

function buildHints(
  zone: ZoneInfo,
  hostname: HostnameStatus,
  contentList: ContentListConfig,
  referenceHostnameCount: number,
  params: Web3GatewayReadinessParams,
): string[] {
  const hints: string[] = [
    "Web3 hostname status values: active=gateway serving traffic, pending=DNS propagating, deleting=removal in progress, error=configuration error",
    "IPFS content list action 'block' denies listed CIDs; 'allow' restricts gateway to serve only listed CIDs",
    "Zone must be in 'active' status before a Web3 hostname can be activated",
  ];
  if (zone.status !== "active") {
    hints.push(
      `Zone is not active (status: ${zone.status}) — Web3 hostname activation will fail until zone is active and nameservers are pointed to Cloudflare`,
    );
  }
  if (!hostname.found) {
    hints.push(
      `Hostname ${params.hostname} has not been created yet — use existing reference configurations to guide new gateway setup`,
    );
  } else if (hostname.status !== "active") {
    hints.push(
      `Hostname ${params.hostname} exists but is not active (status: ${hostname.status}) — check the error field for configuration details`,
    );
  }
  if (hostname.found && !contentList.configured) {
    hints.push(
      `IPFS universal path gateway content list is not configured for ${params.hostname} — no CID filtering is active`,
    );
  }
  if (referenceHostnameCount === 0) {
    hints.push(
      "No existing Web3 hostnames found in this zone — no reference templates available for configuration guidance",
    );
  }
  return hints;
}

function buildContent(
  params: Web3GatewayReadinessParams,
  zone: ZoneInfo,
  hostname: HostnameStatus,
  contentList: ContentListConfig,
  referenceHostnames: Record<string, string>[],
): string {
  const contextLine = `Web3 gateway readiness for ${params.hostname} on zone ${params.zone_id} — ${referenceHostnames.length} existing Web3 hostname(s) found as reference`;
  let tableSection = `## Existing Web3 Hostnames (Reference)\n${contextLine}`;
  if (referenceHostnames.length > 0) {
    const csv = formatCSV(
      ["Name", "Status", "DNSLink", "Created"],
      referenceHostnames,
    );
    tableSection += `\n\n${csv}`;
  } else {
    tableSection += "\n\n(No existing Web3 hostnames in this zone)";
  }

  const zoneSection = [
    "## Zone Readiness",
    `Zone ID: ${zone.id}`,
    `Zone Name: ${zone.name}`,
    `Status: ${zone.status}`,
    `Plan: ${zone.plan}`,
    `Name Servers: ${zone.name_servers.join(", ")}`,
  ].join("\n");

  const hostnameSection = [
    "## Target Hostname Status",
    `Hostname: ${hostname.name}`,
    `Found: ${hostname.found ? "yes" : "no"}`,
    `Status: ${hostname.status}`,
    `DNSLink: ${hostname.dnslink ?? "—"}`,
    `Error: ${hostname.error ?? "—"}`,
    `Created: ${hostname.created_on ?? "—"}`,
  ].join("\n");

  const contentListSection = [
    "## IPFS Content List Configuration",
    `Configured: ${contentList.configured ? "yes" : "no"}`,
    `Action: ${contentList.action ?? "—"}`,
  ].join("\n");

  return [tableSection, zoneSection, hostnameSection, contentListSection].join("\n\n");
}

// ─── Handler ─────────────────────────────────────────────────────

export const web3GatewayReadinessHandler = async (
  rawParams: Web3GatewayReadinessParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as Web3GatewayReadinessParams;

  // Step 1: Fetch c1 and c2 in parallel (both CRITICAL)
  const [r1, r2] = await Promise.allSettled([
    fetchWeb3Hostnames(ctx, params.zone_id),
    fetchZone(ctx, params.zone_id),
  ]);

  if (r1.status === "rejected" || r2.status === "rejected") {
    throw noDataError("Web3 hostnames", `zone ${params.zone_id}`);
  }

  const hostnameListResponse = r1.value;
  const zoneResponse = r2.value;

  // t1: Extract hostname list
  const allHostnames = hostnameListResponse.result ?? [];
  const targetEntry = allHostnames.find((h) => h.name === params.hostname);
  const targetIdentifier = targetEntry?.id ?? null;
  const targetFound = targetEntry !== undefined;
  const referenceRows: Record<string, string>[] = allHostnames
    .filter((h) => h.name !== params.hostname)
    .map((h) => ({
      "Name": h.name,
      "Status": h.status,
      "DNSLink": h.dnslink ?? "—",
      "Created": h.created_on,
    }));

  // t2: Extract zone info
  const zoneResult = zoneResponse.result;
  const zoneInfo: ZoneInfo = {
    id: zoneResult.id,
    name: zoneResult.name,
    status: zoneResult.status,
    plan: zoneResult.plan?.name ?? "Unknown",
    name_servers: zoneResult.name_servers ?? [],
  };

  // Step 2: Fetch c3 (ENRICHMENT, sequential after c1)
  let c3Response: CloudflareResponse<Web3HostnameDetailResult> | null = null;
  if (targetFound && targetIdentifier) {
    try {
      c3Response = await fetchWeb3Hostname(ctx, params.zone_id, targetIdentifier);
    } catch (_e) {
      // ENRICHMENT: degrade gracefully
    }
  }

  // t3: Build hostname status
  const hostnameStatus = buildHostnameStatus(
    params.hostname,
    targetFound,
    targetIdentifier,
    c3Response,
  );

  // Step 3: Fetch c4 (ENRICHMENT, sequential after c3)
  let c4Response: CloudflareResponse<ContentListResult> | null = null;
  if (targetFound && targetIdentifier) {
    try {
      c4Response = await fetchContentList(ctx, params.zone_id, targetIdentifier);
    } catch (_e) {
      // ENRICHMENT: degrade gracefully
    }
  }

  // t4: Build content list config
  const contentListConfig = buildContentListConfig(c4Response);

  // Step 4: Format output
  const budget = getTokenBudget("concise");
  const maxResults = getMaxResults("concise");
  const total = referenceRows.length;
  const shownHostnames = referenceRows.slice(0, maxResults);
  const rawContent = buildContent(params, zoneInfo, hostnameStatus, contentListConfig, shownHostnames);
  const { content, pagination } = enforceTokenBudget(
    rawContent, budget, total, shownHostnames.length, 0,
  );

  // Step 5: Build hints
  const hints = buildHints(zoneInfo, hostnameStatus, contentListConfig, referenceRows.length, params);

  return { content, hints, pagination };
};

void Web3GatewayReadinessInput;
