import type { ToolContext } from "@hugr/kernel/tool";
import type { ToolResult } from "../../types/index.js";
import type { SupabaseProvider } from "../../adapter/client.js";
import { ProjectReadinessCheckInput } from "./schema.js";
import type {
  ProjectReadinessCheckParams,
  OrgItem,
  OrgProjectItem,
  RegionsResponse,
  ProjectDetail,
  HealthResponse,
  BranchDetail,
  BranchDiff,
  OrgCheck,
  ConflictCheck,
  RegionValidation,
  ProjectStatusCheck,
  HealthSummary,
  BranchStatusCheck,
  SchemaValidation,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/supabase-output.js";
import { noDataError } from "../../adapter/supabase-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchOrganizations(ctx: ToolContext<SupabaseProvider>): Promise<OrgItem[]> {
  return ctx.provider.supabase.get<OrgItem[]>("/v1/organizations", {});
}

async function fetchOrgProjects(ctx: ToolContext<SupabaseProvider>, slug: string): Promise<OrgProjectItem[]> {
  return ctx.provider.supabase.get<OrgProjectItem[]>(`/v1/organizations/${slug}/projects`, {});
}

async function fetchAvailableRegions(ctx: ToolContext<SupabaseProvider>): Promise<RegionsResponse> {
  return ctx.provider.supabase.get<RegionsResponse>("/v1/projects/available-regions", {});
}

async function fetchProject(ctx: ToolContext<SupabaseProvider>, ref: string): Promise<ProjectDetail> {
  return ctx.provider.supabase.get<ProjectDetail>(`/v1/projects/${ref}`, {});
}

async function fetchProjectHealth(ctx: ToolContext<SupabaseProvider>, ref: string): Promise<HealthResponse> {
  return ctx.provider.supabase.get<HealthResponse>(`/v1/projects/${ref}/health`, {});
}

async function fetchBranch(ctx: ToolContext<SupabaseProvider>, branchId: string): Promise<BranchDetail> {
  return ctx.provider.supabase.get<BranchDetail>(`/v1/branches/${branchId}`, {});
}

async function fetchBranchDiff(ctx: ToolContext<SupabaseProvider>, branchId: string): Promise<BranchDiff> {
  return ctx.provider.supabase.get<BranchDiff>(`/v1/branches/${branchId}/diff`, {});
}

// ─── Compute helpers ──────────────────────────────────────────────

function computeOrgCheck(orgs: OrgItem[], orgSlug: string): OrgCheck {
  const match = orgs.filter((o) => o.slug === orgSlug);
  if (match.length === 0) {
    throw noDataError("Organization", `Organization not found: ${orgSlug}`);
  }
  return { exists: true, org: match[0]! };
}

function computeConflictCheck(projects: OrgProjectItem[], projectName: string): ConflictCheck {
  const conflicts = projects.filter((p) => p.name.toLowerCase() === projectName.toLowerCase());
  return { conflict: conflicts.length > 0, conflicting_project: conflicts[0] ?? null };
}

function computeRegionValidation(regionsResp: RegionsResponse | null, region?: string | null): RegionValidation {
  if (!regionsResp || regionsResp.regions.length === 0) {
    return { valid: null, available_ids: [], degraded: true };
  }
  const available_ids = regionsResp.regions.map((r) => r.id);
  const valid = region == null ? true : available_ids.includes(region);
  return { valid, available_ids, degraded: false };
}

function computeProjectStatusCheck(project: ProjectDetail): ProjectStatusCheck {
  const project_active = ["ACTIVE_HEALTHY", "ACTIVE_UNHEALTHY", "ACTIVE"].includes(project.status);
  return {
    project_active,
    polling_needed: !project_active,
    status: project.status,
    project: { ref: project.ref, name: project.name, region: project.region, created_at: project.created_at },
  };
}

function computeHealthSummary(healthResp: HealthResponse | null): HealthSummary {
  if (!healthResp || healthResp.services.length === 0) {
    return { composite_ready: null, services: [], unhealthy_services: [], degraded: true };
  }
  const composite_ready = healthResp.services.every((s) => s.status === "HEALTHY");
  const unhealthy_services = healthResp.services.filter((s) => s.status !== "HEALTHY");
  return { composite_ready, services: healthResp.services, unhealthy_services, degraded: false };
}

function computeBranchStatusCheck(branch: BranchDetail): BranchStatusCheck {
  const branch_active = branch.status === "ACTIVE";
  return {
    branch_active,
    polling_needed: !branch_active,
    status: branch.status,
    branch: {
      branch_id_or_ref: branch.branch_id_or_ref,
      name: branch.name,
      project_ref: branch.project_ref,
      created_at: branch.created_at,
    },
  };
}

function computeSchemaValidation(diff: BranchDiff, expectedMigrations: string[]): SchemaValidation {
  const blocks = diff.diff_ddl.split(/(?=--\s*Migration:)/gi).filter(Boolean);
  const found_set = new Set<string>();
  for (const block of blocks) {
    const match = /--\s*Migration:\s*([\w.\-]+)/i.exec(block);
    if (match?.[1]) found_set.add(match[1]);
  }
  const expected_set = new Set(expectedMigrations);
  const unexpected_migrations = [...found_set].filter((m) => !expected_set.has(m));
  const missing_migrations = [...expected_set].filter((m) => !found_set.has(m));
  const valid = unexpected_migrations.length === 0 && missing_migrations.length === 0;
  return { valid, found_migrations: [...found_set], unexpected_migrations, missing_migrations };
}

// ─── Format helpers ───────────────────────────────────────────────

function buildProvisioningChecks(
  orgCheck: OrgCheck,
  conflictCheck: ConflictCheck,
  regionValidation: RegionValidation,
  projectStatusCheck: ProjectStatusCheck,
  healthSummary: HealthSummary,
): string {
  const headers = ["Check", "Status", "Detail"];
  const rows: Record<string, string>[] = [
    {
      "Check": "Organization exists",
      "Status": orgCheck.exists ? "PASS" : "FAIL",
      "Detail": orgCheck.org.slug,
    },
    {
      "Check": "No naming conflict",
      "Status": conflictCheck.conflict ? "FAIL" : "PASS",
      "Detail": conflictCheck.conflicting_project ? `Conflict: ${conflictCheck.conflicting_project.ref}` : "No conflict",
    },
    {
      "Check": "Region valid",
      "Status": regionValidation.degraded ? "UNKNOWN" : regionValidation.valid ? "PASS" : "FAIL",
      "Detail": regionValidation.degraded ? "Region check degraded" : regionValidation.valid ? "Region available" : "Region not found",
    },
    {
      "Check": "Project active",
      "Status": projectStatusCheck.project_active ? "PASS" : "FAIL",
      "Detail": projectStatusCheck.status,
    },
    {
      "Check": "Services healthy",
      "Status": healthSummary.degraded ? "UNKNOWN" : healthSummary.composite_ready ? "PASS" : "FAIL",
      "Detail": healthSummary.degraded
        ? "Health check degraded"
        : healthSummary.unhealthy_services.length === 0
          ? "All healthy"
          : `Unhealthy: ${healthSummary.unhealthy_services.map((s) => s.name).join(", ")}`,
    },
  ];
  return formatCSV(headers, rows);
}

function buildBranchChecks(
  projectStatusCheck: ProjectStatusCheck,
  branchStatusCheck: BranchStatusCheck,
  schemaValidation: SchemaValidation,
): string {
  const headers = ["Check", "Status", "Detail"];
  const rows: Record<string, string>[] = [
    {
      "Check": "Production project active",
      "Status": projectStatusCheck.project_active ? "PASS" : "FAIL",
      "Detail": projectStatusCheck.status,
    },
    {
      "Check": "Branch active",
      "Status": branchStatusCheck.branch_active ? "PASS" : "FAIL",
      "Detail": branchStatusCheck.status,
    },
    {
      "Check": "Schema diff valid",
      "Status": schemaValidation.valid ? "PASS" : "FAIL",
      "Detail": schemaValidation.valid
        ? `${schemaValidation.found_migrations.length} migration(s) match`
        : `Unexpected: ${schemaValidation.unexpected_migrations.join(", ")} | Missing: ${schemaValidation.missing_migrations.join(", ")}`,
    },
  ];
  return formatCSV(headers, rows);
}

function buildServiceHealthTable(healthSummary: HealthSummary): string {
  if (healthSummary.degraded || healthSummary.services.length === 0) return "";
  const headers = ["Service", "Status", "Error"];
  const rows: Record<string, string>[] = healthSummary.services.map((s) => ({
    "Service": s.name,
    "Status": s.status,
    "Error": s.error ?? "",
  }));
  return formatCSV(headers, rows);
}

function buildSchemaDiffTable(schemaValidation: SchemaValidation, expectedMigrations: string[]): string {
  const allMigrations = new Set([...schemaValidation.found_migrations, ...expectedMigrations]);
  const headers = ["Migration", "Status", "Note"];
  const rows: Record<string, string>[] = [...allMigrations].map((m) => {
    const inFound = schemaValidation.found_migrations.includes(m);
    const inExpected = expectedMigrations.includes(m);
    const status = inFound && inExpected ? "MATCH" : inFound ? "UNEXPECTED" : "MISSING";
    const note = status === "MATCH" ? "Expected and found" : status === "UNEXPECTED" ? "Not in expected list" : "Not found in diff";
    return { "Migration": m, "Status": status, "Note": note };
  });
  return formatCSV(headers, rows);
}

// ─── Handler ──────────────────────────────────────────────────────

export const projectReadinessCheckHandler= async (rawParams: Record<string, unknown>, ctx: ToolContext<SupabaseProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as ProjectReadinessCheckParams;
  const budget = getTokenBudget("detailed", ctx.env);
  const maxResults = getMaxResults("detailed");

  // ── Step 1: Fetch data ─────────────────────────────────────

  let orgCheck: OrgCheck | null = null;
  let conflictCheck: ConflictCheck | null = null;
  let regionValidation: RegionValidation | null = null;
  let healthSummary: HealthSummary | null = null;
  let branchStatusCheck: BranchStatusCheck | null = null;
  let schemaValidation: SchemaValidation | null = null;

  if (params.mode === "project_provisioning") {
    const [rOrgs, rRegions, rProject] = await Promise.allSettled([
      fetchOrganizations(ctx),
      fetchAvailableRegions(ctx),
      fetchProject(ctx, params.project_ref),
    ]);

    if (rProject.status === "rejected") throw noDataError("Project", params.project_ref);

    const projectDetail = rProject.value;
    const projectStatusCheck = computeProjectStatusCheck(projectDetail);

    const orgs = rOrgs.status === "fulfilled" ? rOrgs.value : [];
    if (rOrgs.status === "rejected") throw noDataError("Organization", "organizations list");

    if (params.org_slug) {
      orgCheck = computeOrgCheck(orgs, params.org_slug);
    }

    const regionsResp = rRegions.status === "fulfilled" ? rRegions.value : null;
    regionValidation = computeRegionValidation(regionsResp, params.region);

    let orgProjects: OrgProjectItem[] = [];
    if (params.org_slug && params.project_name) {
      try {
        orgProjects = await fetchOrgProjects(ctx, params.org_slug);
      } catch {
        orgProjects = [];
      }
      conflictCheck = computeConflictCheck(orgProjects, params.project_name);
    }

    let healthResp: HealthResponse | null = null;
    try {
      healthResp = await fetchProjectHealth(ctx, params.project_ref);
    } catch {
      healthResp = null;
    }
    healthSummary = computeHealthSummary(healthResp);

    const verdict = deriveProvisioningVerdict(orgCheck, conflictCheck, regionValidation, projectStatusCheck, healthSummary);
    const checksTable = buildProvisioningChecks(
      orgCheck ?? { exists: true, org: { slug: "", name: "", created_at: "" } },
      conflictCheck ?? { conflict: false, conflicting_project: null },
      regionValidation,
      projectStatusCheck,
      healthSummary,
    );
    const healthTable = buildServiceHealthTable(healthSummary);

    const contextLine = `Mode: ${params.mode} | Project: ${params.project_ref} | Verdict: ${verdict}`;
    let content = `${contextLine}\n\n## Pre-flight Checks\n\n${checksTable}`;
    if (healthTable) content += `\n\n## Service Health Breakdown\n\n${healthTable}`;

    const total = 1;
    const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, Math.min(maxResults, total), 0);

    const hints = buildProvisioningHints(
      params,
      projectStatusCheck,
      healthSummary,
      conflictCheck,
      regionValidation,
    );

    return { content: trimmed, hints, pagination };
  }

  // branch_setup mode
  const rProject = await Promise.allSettled([fetchProject(ctx, params.project_ref)]);
  if (rProject[0].status === "rejected") throw noDataError("Project", params.project_ref);
  const projectDetail = rProject[0].value;
  const projectStatusCheck = computeProjectStatusCheck(projectDetail);

  if (!params.branch_id) throw noDataError("Branch", "branch_id required for branch_setup mode");

  const [rBranch, rDiff] = await Promise.allSettled([
    fetchBranch(ctx, params.branch_id),
    fetchBranchDiff(ctx, params.branch_id),
  ]);

  if (rBranch.status === "rejected") throw noDataError("Branch", params.branch_id);
  if (rDiff.status === "rejected") throw noDataError("BranchDiff", params.branch_id);

  branchStatusCheck = computeBranchStatusCheck(rBranch.value);
  schemaValidation = computeSchemaValidation(rDiff.value, params.expected_migrations ?? []);

  const verdict = deriveBranchVerdict(projectStatusCheck, branchStatusCheck, schemaValidation);
  const checksTable = buildBranchChecks(projectStatusCheck, branchStatusCheck, schemaValidation);
  const schemaDiffTable = buildSchemaDiffTable(schemaValidation, params.expected_migrations ?? []);

  const contextLine = `Mode: ${params.mode} | Project: ${params.project_ref} | Verdict: ${verdict}`;
  let content = `${contextLine}\n\n## Pre-flight Checks\n\n${checksTable}`;
  if (schemaDiffTable) content += `\n\n## Schema Diff Validation\n\n${schemaDiffTable}`;

  const total = 1;
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, Math.min(maxResults, total), 0);

  const hints = buildBranchHints(params, projectStatusCheck, branchStatusCheck, schemaValidation);

  return { content: trimmed, hints, pagination };
};

// ─── Verdict helpers ──────────────────────────────────────────────

function deriveProvisioningVerdict(
  orgCheck: OrgCheck | null,
  conflictCheck: ConflictCheck | null,
  regionValidation: RegionValidation,
  projectStatusCheck: ProjectStatusCheck,
  healthSummary: HealthSummary,
): string {
  const orgOk = orgCheck == null || orgCheck.exists === true;
  const noConflict = conflictCheck == null || conflictCheck.conflict === false;
  const regionOk = regionValidation.valid !== false;
  const projectOk = projectStatusCheck.project_active === true;
  const healthOk = healthSummary.composite_ready !== false;
  return orgOk && noConflict && regionOk && projectOk && healthOk ? "READY" : "NOT_READY";
}

function deriveBranchVerdict(
  projectStatusCheck: ProjectStatusCheck,
  branchStatusCheck: BranchStatusCheck,
  schemaValidation: SchemaValidation,
): string {
  return projectStatusCheck.project_active && branchStatusCheck.branch_active && schemaValidation.valid
    ? "READY"
    : "NOT_READY";
}

// ─── Hints helpers ────────────────────────────────────────────────

function buildProvisioningHints(
  params: ProjectReadinessCheckParams,
  projectStatusCheck: ProjectStatusCheck,
  healthSummary: HealthSummary,
  conflictCheck: ConflictCheck | null,
  regionValidation: RegionValidation,
): string[] {
  const hints: string[] = [
    "Project status values that indicate readiness: ACTIVE_HEALTHY (fully ready), ACTIVE_UNHEALTHY (running but degraded), ACTIVE (legacy alias). Non-ready states: COMING_UP, PAUSED, UNKNOWN — re-poll until ACTIVE status appears.",
    "All sub-services (auth, database, storage, realtime) must simultaneously report status HEALTHY for the project health check to pass. A single unhealthy service blocks the READY verdict.",
    "Organization slug is case-sensitive — ensure the slug matches exactly the value returned by the organizations list endpoint.",
  ];
  if (projectStatusCheck.polling_needed) {
    hints.push(
      `Project ${params.project_ref} is still provisioning (current status: ${projectStatusCheck.status}) — re-run this check in 30–60 seconds to poll for ACTIVE status.`,
    );
  }
  if (healthSummary.unhealthy_services.length > 0) {
    hints.push(
      `${healthSummary.unhealthy_services.length} service(s) are not HEALTHY: ${healthSummary.unhealthy_services.map((s) => s.name).join(", ")} — project is not safe for handoff until all services recover.`,
    );
  }
  if (conflictCheck?.conflict === true && conflictCheck.conflicting_project) {
    hints.push(
      `Project name '${params.project_name}' already exists in org '${params.org_slug}' (existing ref: ${conflictCheck.conflicting_project.ref}) — choose a different name before provisioning.`,
    );
  }
  if (regionValidation.degraded) {
    hints.push(
      `Available regions list could not be fetched — region validation was skipped. Confirm region '${params.region}' is valid against Supabase documentation before proceeding with provisioning.`,
    );
  }
  return hints;
}

function buildBranchHints(
  params: ProjectReadinessCheckParams,
  projectStatusCheck: ProjectStatusCheck,
  branchStatusCheck: BranchStatusCheck,
  schemaValidation: SchemaValidation,
): string[] {
  const hints: string[] = [
    "Branch status values: ACTIVE (ready for diff and merge), CREATING (still provisioning — re-poll in 30–60 s), RESTORING (branch restore in progress — re-poll), UNKNOWN (error state).",
    "Branch schema diff comparison uses migration name string-matching via SQL comment convention '-- Migration: {name}'. Semantically equivalent SQL with different formatting or different comment style is treated as a mismatch.",
  ];
  if (projectStatusCheck.polling_needed) {
    hints.push(
      `Project ${params.project_ref} is still provisioning (current status: ${projectStatusCheck.status}) — re-run this check in 30–60 seconds to poll for ACTIVE status.`,
    );
  }
  if (branchStatusCheck.polling_needed) {
    hints.push(
      `Branch ${params.branch_id} is still creating (current status: ${branchStatusCheck.status}) — re-run this check in 30–60 seconds to poll for ACTIVE status.`,
    );
  }
  if (schemaValidation.unexpected_migrations.length > 0) {
    hints.push(
      `${schemaValidation.unexpected_migrations.length} unexpected migration(s) found in branch diff that are not in the expected list: ${schemaValidation.unexpected_migrations.join(", ")} — manual review required before merge approval.`,
    );
  }
  if (schemaValidation.missing_migrations.length > 0) {
    hints.push(
      `${schemaValidation.missing_migrations.length} expected migration(s) not found in branch diff: ${schemaValidation.missing_migrations.join(", ")} — confirm migrations were applied to the branch before this check.`,
    );
  }
  return hints;
}

void ProjectReadinessCheckInput;
