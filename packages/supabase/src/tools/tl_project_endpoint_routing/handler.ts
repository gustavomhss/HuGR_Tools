import type { ToolContext } from "@hugr/kernel/tool";
import type { ToolResult } from "../../types/index.js";
import type { SupabaseProvider } from "../../adapter/client.js";
import { ProjectEndpointRoutingInput } from "./schema.js";
import type {
  ProjectEndpointRoutingParams,
  ProjectInfo,
  CustomHostnameInfo,
  VanitySubdomainInfo,
  RoutingResolution,
  CustomHostnameResponse,
  VanitySubdomainResponse,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/supabase-output.js";
import { noDataError } from "../../adapter/supabase-errors.js";
import { sanitizeForOutput } from "../../adapter/supabase-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchProjects(ctx: ToolContext<SupabaseProvider>): Promise<ProjectInfo[]> {
  return ctx.provider.supabase.get<ProjectInfo[]>("/v1/projects", {});
}

async function fetchCustomHostname(
  ctx: ToolContext<SupabaseProvider>,
  ref: string,
): Promise<CustomHostnameResponse> {
  return ctx.provider.supabase.get<CustomHostnameResponse>(
    `/v1/projects/${ref}/custom-hostname`,
    {},
  );
}

async function fetchVanitySubdomain(
  ctx: ToolContext<SupabaseProvider>,
  ref: string,
): Promise<VanitySubdomainResponse> {
  return ctx.provider.supabase.get<VanitySubdomainResponse>(
    `/v1/projects/${ref}/vanity-subdomain`,
    {},
  );
}

// ─── Extract helpers ─────────────────────────────────────────────

function extractCustomHostnameInfo(resp: CustomHostnameResponse): CustomHostnameInfo {
  return {
    hostname: resp.custom_hostname ?? null,
    status: resp.status ?? "not_configured",
    ssl_status: resp.ssl?.status ?? "unknown",
    verification_records: resp.data ?? [],
  };
}

function extractVanitySubdomainInfo(resp: VanitySubdomainResponse): VanitySubdomainInfo {
  return {
    subdomain: resp.custom_domain ?? null,
    status: resp.status ?? "not_configured",
  };
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeRoutingResolution(
  ch: CustomHostnameInfo,
  vs: VanitySubdomainInfo,
  projectRef: string,
): RoutingResolution {
  if (ch.status === "active") {
    return { routing_type: "CUSTOM_HOSTNAME", active_endpoint: ch.hostname ?? `${projectRef}.supabase.co` };
  }
  if (vs.status === "active") {
    return { routing_type: "VANITY_SUBDOMAIN", active_endpoint: `${vs.subdomain}.supabase.co` };
  }
  return { routing_type: "DEFAULT", active_endpoint: `${projectRef}.supabase.co` };
}

// ─── Format helpers ──────────────────────────────────────────────

function buildInvestigationContent(
  ch: CustomHostnameInfo,
  vs: VanitySubdomainInfo,
  routing: RoutingResolution,
  projectRef: string,
): string {
  const kvLines = [
    `Active Endpoint: ${routing.active_endpoint}`,
    `Routing Type: ${routing.routing_type}`,
    `Project Ref: ${projectRef}`,
  ].join("\n");

  const hostnameRows: Record<string, string>[] = [{
    "Hostname": ch.hostname ?? "(not configured)",
    "Status": ch.status,
    "SSL Status": ch.ssl_status,
    "DNS Verification": ch.verification_records.length > 0
      ? `${ch.verification_records.length} entry(s) pending`
      : "none",
  }];

  const resolvedEndpoint = vs.subdomain ? `${vs.subdomain}.supabase.co` : "(not configured)";
  const vanityRows: Record<string, string>[] = [{
    "Subdomain": vs.subdomain ?? "(not configured)",
    "Status": vs.status,
    "Resolved Endpoint": resolvedEndpoint,
  }];

  return [
    `## Routing Resolution\n${kvLines}`,
    `## Custom Hostname Configuration\n${formatCSV(["Hostname", "Status", "SSL Status", "DNS Verification"], hostnameRows)}`,
    `## Vanity Subdomain Configuration\n${formatCSV(["Subdomain", "Status", "Resolved Endpoint"], vanityRows)}`,
  ].join("\n\n");
}

async function buildAuditContent(ctx: ToolContext<SupabaseProvider>, projects: ProjectInfo[]): Promise<string> {
  const headers = ["Project", "Ref", "Routing Type", "Active Endpoint", "Custom Hostname Status", "Vanity Subdomain Status"];
  const fallbackCh: CustomHostnameResponse = { custom_hostname: null, status: "unknown", ssl: { status: "unknown" }, data: [] };
  const fallbackVs: VanitySubdomainResponse = { custom_domain: null, status: "unknown" };

  const rows: Record<string, string>[] = [];
  for (const project of projects) {
    const [c2, c3] = await Promise.allSettled([
      fetchCustomHostname(ctx, project.ref),
      fetchVanitySubdomain(ctx, project.ref),
    ]);
    const ch = extractCustomHostnameInfo(c2.status === "fulfilled" ? c2.value : fallbackCh);
    const vs = extractVanitySubdomainInfo(c3.status === "fulfilled" ? c3.value : fallbackVs);
    const routing = computeRoutingResolution(ch, vs, project.ref);
    rows.push({
      "Project": project.name,
      "Ref": project.ref,
      "Routing Type": routing.routing_type,
      "Active Endpoint": routing.active_endpoint,
      "Custom Hostname Status": ch.status,
      "Vanity Subdomain Status": vs.status,
    });
  }

  const order: Record<string, number> = { CUSTOM_HOSTNAME: 0, VANITY_SUBDOMAIN: 1, DEFAULT: 2 };
  rows.sort((a, b) => {
    const typeCmp = (order[a["Routing Type"] ?? ""] ?? 2) - (order[b["Routing Type"] ?? ""] ?? 2);
    return typeCmp !== 0 ? typeCmp : (a["Project"] ?? "").localeCompare(b["Project"] ?? "");
  });

  return `## Fleet Routing Audit\n${formatCSV(headers, rows)}`;
}

// ─── Handler ─────────────────────────────────────────────────────

export const projectEndpointRoutingHandler= async (rawParams: Record<string, unknown>, ctx: ToolContext<SupabaseProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as ProjectEndpointRoutingParams;
  const mode = params.mode ?? "investigation";
  const budget = getTokenBudget("concise", ctx.env);
  const degraded: string[] = [];

  const fallbackCh: CustomHostnameResponse = { custom_hostname: null, status: "unknown", ssl: { status: "unknown" }, data: [] };
  const fallbackVs: VanitySubdomainResponse = { custom_domain: null, status: "unknown" };

  // Step 1: Fetch c2 + c3 in parallel (always needed for investigation; also for primary project in audit)
  const [c2, c3] = await Promise.allSettled([
    fetchCustomHostname(ctx, params.project_ref),
    fetchVanitySubdomain(ctx, params.project_ref),
  ]);

  if (c2.status === "rejected") degraded.push("CustomHostname");
  if (c3.status === "rejected") degraded.push("VanitySubdomain");

  const chResp = c2.status === "fulfilled" ? c2.value : fallbackCh;
  const vsResp = c3.status === "fulfilled" ? c3.value : fallbackVs;

  // Step 2: Transform
  const customHostnameInfo = extractCustomHostnameInfo(chResp);
  const vanitySubdomainInfo = extractVanitySubdomainInfo(vsResp);
  const safeProjectRef = sanitizeForOutput(params.project_ref);
  const routingResolution = computeRoutingResolution(customHostnameInfo, vanitySubdomainInfo, safeProjectRef);

  // Step 3: Format output
  let content: string;
  let total: number;

  if (mode === "audit") {
    const [c1] = await Promise.allSettled([fetchProjects(ctx)]);
    const projects = c1.status === "fulfilled" ? c1.value : [];
    if (c1.status === "rejected") degraded.push("Projects");
    if (projects.length === 0) throw noDataError("Project", "fleet audit");
    const maxResults = getMaxResults("concise");
    const shown = projects.slice(0, maxResults);
    total = projects.length;
    content = await buildAuditContent(ctx, shown);
  } else {
    const contextLine = `Endpoint routing for project ${safeProjectRef} — active endpoint: ${routingResolution.active_endpoint} (${routingResolution.routing_type})`;
    content = `${contextLine}\n\n${buildInvestigationContent(customHostnameInfo, vanitySubdomainInfo, routingResolution, safeProjectRef)}`;
    total = 1;
  }

  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, total, 0);

  // Step 4: Hints
  const hints: string[] = [
    `Routing priority: custom hostname (highest) → vanity subdomain → default (${safeProjectRef}.supabase.co)`,
    "Custom hostname requires DNS verification and activation before becoming the active endpoint. Status progresses: not_configured → 2_initiated → 3_challenge_verified → active",
    "Vanity subdomain format: {subdomain}.supabase.co — configured per-project via the Supabase dashboard or API",
  ];

  if (routingResolution.routing_type === "DEFAULT") {
    hints.push(`Project ${safeProjectRef} is using default routing (${safeProjectRef}.supabase.co) — no custom hostname or vanity subdomain is currently active`);
  }
  if (customHostnameInfo.hostname !== null && customHostnameInfo.status !== "active") {
    hints.push(`Custom hostname is configured but not yet active (current status: ${customHostnameInfo.status}) — DNS verification may be pending or incomplete`);
  }
  if (routingResolution.routing_type === "CUSTOM_HOSTNAME") {
    hints.push("Custom hostname is active and serving as the primary endpoint. Any configured vanity subdomain is overridden by the custom hostname");
  }
  if (customHostnameInfo.ssl_status !== "active" && customHostnameInfo.hostname !== null) {
    hints.push(`SSL certificate for custom hostname is not yet active (status: ${customHostnameInfo.ssl_status}) — HTTPS may not be available on the custom domain`);
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};

void ProjectEndpointRoutingInput;
