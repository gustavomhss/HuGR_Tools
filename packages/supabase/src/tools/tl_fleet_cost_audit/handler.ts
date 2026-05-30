import type { ToolContext } from "@hugr/kernel/tool";
import type { ToolResult } from "../../types/index.js";
import type { SupabaseProvider } from "../../adapter/client.js";
import { FleetCostAuditInput } from "./schema.js";
import type { FleetCostAuditParams } from "./types.js";
import type {
  OrganizationItem,
  ProjectItem,
  ActiveProject,
  BillingAddonResponse,
  ProjectWithAddons,
} from "./types.js";
import {
  formatCSV,
  enforceTokenBudget,
  getTokenBudget,
  getMaxResults,
} from "../../adapter/supabase-output.js";
import { sanitizeForOutput } from "../../adapter/supabase-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchOrganizations(ctx: ToolContext<SupabaseProvider>): Promise<OrganizationItem[]> {
  return ctx.provider.supabase.get<OrganizationItem[]>("/v1/organizations");
}

async function fetchOrgProjects(ctx: ToolContext<SupabaseProvider>, slug: string): Promise<ProjectItem[]> {
  // API returns { projects: [...] } wrapper, not a bare array
  const raw = await ctx.provider.supabase.get<{ projects?: ProjectItem[] } | ProjectItem[]>(
    `/v1/organizations/${slug}/projects`,
  );
  if (Array.isArray(raw)) return raw;
  return (raw as { projects?: ProjectItem[] }).projects ?? [];
}

async function fetchBillingAddons(ctx: ToolContext<SupabaseProvider>, ref: string): Promise<BillingAddonResponse> {
  return ctx.provider.supabase.get<BillingAddonResponse>(`/v1/projects/${ref}/billing/addons`);
}

async function fetchProjectDetail(ctx: ToolContext<SupabaseProvider>, ref: string): Promise<ProjectItem> {
  return ctx.provider.supabase.get<ProjectItem>(`/v1/projects/${ref}`);
}

// ─── Transform helpers ───────────────────────────────────────────

function filterOrgs(
  orgs: OrganizationItem[],
  orgSlugs: string[] | undefined,
): OrganizationItem[] {
  if (!orgSlugs || orgSlugs.length === 0) return orgs;
  return orgs.filter((o) => orgSlugs.includes(o.slug));
}

function mergeActiveProjects(
  filteredOrgs: OrganizationItem[],
  projectResults: PromiseSettledResult<ProjectItem[]>[],
): ActiveProject[] {
  const active: ActiveProject[] = [];
  for (let i = 0; i < filteredOrgs.length; i++) {
    const org = filteredOrgs[i]!;
    const result = projectResults[i]!;
    const projects = result.status === "fulfilled" ? result.value : [];
    for (const p of projects) {
      if (p.status === "ACTIVE") {
        active.push({ ...p, org_slug: org.slug, org_name: org.name });
      }
    }
  }
  return active;
}

// ─── Addon audit ─────────────────────────────────────────────────

type AddonAuditResult = {
  content: string;
  addonCount: number;
  projectsWithAddonsCount: number;
  failedCount: number;
};

async function buildAddonAudit(
  ctx: ToolContext<SupabaseProvider>,
  activeProjects: ActiveProject[],
  maxResults: number,
): Promise<AddonAuditResult> {
  if (activeProjects.length === 0) {
    return { content: "## Billing Add-on Inventory\n\nNo active projects in fleet.", addonCount: 0, projectsWithAddonsCount: 0, failedCount: 0 };
  }
  const addonResults = await Promise.allSettled(
    activeProjects.map((p) => fetchBillingAddons(ctx, p.ref)),
  );
  let addonCount = 0;
  let projectsWithAddonsCount = 0;
  let failedCount = 0;
  const projectsWithAddons: ProjectWithAddons[] = activeProjects.map((p, i) => {
    const result = addonResults[i]!;
    if (result.status === "rejected") failedCount++;
    const addons = result.status === "fulfilled" ? (result.value.addons ?? []) : [];
    const addon_count = addons.length;
    const is_candidate = addon_count > 0;
    if (is_candidate) projectsWithAddonsCount++;
    addonCount += addon_count;
    return { ...p, addons, addon_count, is_candidate };
  });
  const sorted = [...projectsWithAddons].sort((a, b) => {
    const diff = b.addon_count - a.addon_count;
    return diff !== 0 ? diff : a.name.localeCompare(b.name);
  });
  const shown = sorted.slice(0, maxResults);
  const headers = ["Org", "Project", "Region", "Add-on Count", "Add-on Variant", "Add-on Type"];
  const rows: Record<string, string>[] = shown.map((p) => ({
    "Org": p.org_name,
    "Project": p.name,
    "Region": p.region,
    "Add-on Count": String(p.addon_count),
    "Add-on Variant": p.addons.map((a) => a.addon_variant).join(", "),
    "Add-on Type": p.addons.map((a) => a.type).join(", "),
  }));
  const content = `## Billing Add-on Inventory\n\n${formatCSV(headers, rows)}`;
  return { content, addonCount, projectsWithAddonsCount, failedCount };
}

// ─── Idle classification ──────────────────────────────────────────

type IdleClassificationResult = { content: string; pauseCandidateCount: number };

async function buildIdleClassification(
  ctx: ToolContext<SupabaseProvider>,
  devStagingOrgSlugs: string[] | undefined,
  activeProjects: ActiveProject[],
  maxResults: number,
): Promise<IdleClassificationResult> {
  const devStagingSet = new Set(devStagingOrgSlugs ?? []);
  const candidates = activeProjects.filter(
    (p) => devStagingSet.size > 0 && devStagingSet.has(p.org_slug),
  );
  if (candidates.length === 0) {
    return { content: "## Pause Candidates\n\nNo ACTIVE projects found in dev/staging orgs.", pauseCandidateCount: 0 };
  }
  const detailResults = await Promise.allSettled(
    candidates.map((p) => fetchProjectDetail(ctx, p.ref)),
  );
  const enriched = candidates.map((p, i) => {
    const result = detailResults[i]!;
    const detail = result.status === "fulfilled" ? result.value : p;
    return {
      ref: detail.ref,
      name: detail.name,
      org_slug: p.org_slug,
      org_name: p.org_name,
      org_classification: "DEV_STAGING",
      region: detail.region,
      status: detail.status,
      created_at: detail.created_at,
    };
  });
  const sorted = [...enriched].sort((a, b) => {
    const orgCmp = a.org_name.localeCompare(b.org_name);
    return orgCmp !== 0 ? orgCmp : a.created_at.localeCompare(b.created_at);
  });
  const shown = sorted.slice(0, maxResults);
  const headers = ["Org", "Org Classification", "Project Ref", "Project Name", "Region", "Created At"];
  const rows: Record<string, string>[] = shown.map((p) => ({
    "Org": p.org_name,
    "Org Classification": p.org_classification,
    "Project Ref": p.ref,
    "Project Name": p.name,
    "Region": p.region,
    "Created At": p.created_at,
  }));
  const content = `## Pause Candidates\n\n${formatCSV(headers, rows)}`;
  return { content, pauseCandidateCount: shown.length };
}

// ─── Output helpers ──────────────────────────────────────────────

function buildFleetSummary(orgCount: number, projectCount: number, mode: string): string {
  return [
    "## Fleet Summary",
    "",
    `Org count: ${orgCount}`,
    `Active project count: ${projectCount}`,
    `Audit mode: ${sanitizeForOutput(mode)}`,
  ].join("\n");
}

function buildKnownLimitations(): string {
  return [
    "## Known Limitations",
    "",
    "- BillingAddon API does not return cost amounts — savings estimation requires manual Supabase pricing lookup",
    "- Idle classification relies on org slug classification only — traffic-based idle detection (Analytics API) is unavailable in this server",
    "- Projects in COMING_UP, PAUSED, or INACTIVE status are excluded from audit scope",
  ].join("\n");
}

// ─── Handler ─────────────────────────────────────────────────────

export const fleetCostAuditHandler= async (rawParams: Record<string, unknown>, ctx: ToolContext<SupabaseProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as FleetCostAuditParams;

  // Step 1: Fetch data
  const orgs = await fetchOrganizations(ctx);
  const filteredOrgs = filterOrgs(orgs, params.org_slugs);

  const projectResults = await Promise.allSettled(
    filteredOrgs.map((org) => fetchOrgProjects(ctx, org.slug)),
  );
  const activeProjects = mergeActiveProjects(filteredOrgs, projectResults);

  const budget = getTokenBudget("detailed", ctx.env);
  const maxResults = getMaxResults("detailed");

  // Step 2: Mode branch
  const hints: string[] = [
    "BillingAddon listings do not include cost amounts or tier pricing data — savings estimation requires manual cross-reference with Supabase pricing documentation",
    "Idle classification uses project status and org type as a proxy for traffic activity — confirming zero API requests in the past 30 days requires the Analytics API which is cross-cluster and unavailable in this server",
    "Project status values: ACTIVE (running and healthy), PAUSED (billing suspended), INACTIVE (soft-deleted), COMING_UP (provisioning in progress)",
  ];

  let modeContent: string;
  if (params.mode === "addon_audit") {
    const result = await buildAddonAudit(ctx, activeProjects, maxResults);
    modeContent = result.content;
    if (result.failedCount > 0) {
      hints.push(`Partial data: ${result.failedCount} add-on fetch(es) failed and fell back to empty add-on list`);
    }
    if (result.addonCount === 0) {
      hints.push(`No billing add-ons found across ${activeProjects.length} active projects — fleet is running on base compute only`);
    } else {
      hints.push(`${result.addonCount} add-ons found across ${result.projectsWithAddonsCount} projects — review ranked list for over-provisioning candidates`);
    }
  } else {
    const result = await buildIdleClassification(ctx, params.dev_staging_org_slugs, activeProjects, maxResults);
    modeContent = result.content;
    if (result.pauseCandidateCount === 0) {
      hints.push("No ACTIVE projects found in dev/staging orgs — verify dev_staging_org_slugs list or confirm all dev/staging projects are already PAUSED");
    } else {
      hints.push(`${result.pauseCandidateCount} ACTIVE projects in dev/staging orgs are eligible for pausing consideration — verify individually before scheduling pause`);
    }
  }

  if (filteredOrgs.length === 0) {
    hints.push("No organizations found — verify the API token has organization-level read permissions");
  }

  // Step 3: Build and trim output
  const fleetSummary = buildFleetSummary(filteredOrgs.length, activeProjects.length, params.mode);
  const limitations = buildKnownLimitations();
  const fullContent = [fleetSummary, modeContent, limitations].join("\n\n");

  const total = activeProjects.length;
  const shown = Math.min(total, maxResults);
  const { content: trimmed, pagination } = enforceTokenBudget(fullContent, budget, total, shown, 0);

  return { content: trimmed, hints, pagination };
};

void FleetCostAuditInput;
