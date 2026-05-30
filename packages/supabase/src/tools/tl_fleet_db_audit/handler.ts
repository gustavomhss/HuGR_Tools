import type { ToolContext } from "@hugr/kernel/tool";
import type { ToolResult } from "../../types/index.js";
import type { SupabaseProvider } from "../../adapter/client.js";
import { FleetDbAuditInput } from "./schema.js";
import type {
  FleetDbAuditParams,
  ProjectItem,
  DatabaseBackup,
  DiskConfig,
  DiskUtil,
  AuditedProject,
} from "./types.js";
import {
  formatCSV,
  enforceTokenBudget,
  getTokenBudget,
  getMaxResults,
} from "../../adapter/supabase-output.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchProjects(ctx: ToolContext<SupabaseProvider>): Promise<ProjectItem[]> {
  return ctx.provider.supabase.get<ProjectItem[]>("/v1/projects");
}

async function fetchProjectBackups(
  ctx: ToolContext<SupabaseProvider>,
  ref: string,
): Promise<DatabaseBackup[]> {
  return ctx.provider.supabase.get<DatabaseBackup[]>(
    `/v1/projects/${ref}/database/backups`,
  );
}

async function fetchProjectDiskConfig(
  ctx: ToolContext<SupabaseProvider>,
  ref: string,
): Promise<DiskConfig | null> {
  return ctx.provider.supabase.get<DiskConfig | null>(`/v1/projects/${ref}/config/disk`);
}

async function fetchProjectDiskUtil(
  ctx: ToolContext<SupabaseProvider>,
  ref: string,
): Promise<DiskUtil | null> {
  return ctx.provider.supabase.get<DiskUtil | null>(
    `/v1/projects/${ref}/config/disk/util`,
  );
}

// ─── Transform helpers ───────────────────────────────────────────

function filterProjects(
  projects: ProjectItem[],
  params: FleetDbAuditParams,
): ProjectItem[] {
  let filtered = projects;
  if (params.org_id) {
    filtered = filtered.filter((p) => p.organization_id === params.org_id);
  }
  if (params.project_refs && params.project_refs.length > 0) {
    const refs = new Set(params.project_refs);
    filtered = filtered.filter((p) => refs.has(p.ref));
  }
  return filtered;
}

type ProjectDataMaps = {
  backupsMap: Map<string, DatabaseBackup[]>;
  diskConfigMap: Map<string, DiskConfig | null>;
  diskUtilMap: Map<string, DiskUtil | null>;
};

async function fetchPerProjectData(
  ctx: ToolContext<SupabaseProvider>,
  projects: ProjectItem[],
): Promise<ProjectDataMaps> {
  const backupsMap = new Map<string, DatabaseBackup[]>();
  const diskConfigMap = new Map<string, DiskConfig | null>();
  const diskUtilMap = new Map<string, DiskUtil | null>();

  await Promise.allSettled(
    projects.map(async (project) => {
      const [r2, r3, r4] = await Promise.allSettled([
        fetchProjectBackups(ctx, project.ref),
        fetchProjectDiskConfig(ctx, project.ref),
        fetchProjectDiskUtil(ctx, project.ref),
      ]);
      backupsMap.set(project.ref, r2.status === "fulfilled" ? r2.value : []);
      diskConfigMap.set(project.ref, r3.status === "fulfilled" ? r3.value : null);
      diskUtilMap.set(project.ref, r4.status === "fulfilled" ? r4.value : null);
    }),
  );

  return { backupsMap, diskConfigMap, diskUtilMap };
}

function computeAuditedProjects(
  projects: ProjectItem[],
  { backupsMap, diskConfigMap, diskUtilMap }: ProjectDataMaps,
): AuditedProject[] {
  return projects.map((project) => {
    const backups = backupsMap.get(project.ref) ?? [];
    const diskConfig = diskConfigMap.get(project.ref) ?? null;
    const diskUtil = diskUtilMap.get(project.ref) ?? null;

    const backupCount = backups.length;
    const latestBackupAt =
      backupCount > 0
        ? backups.reduce(
            (max, b) => (b.created_at > max ? b.created_at : max),
            backups[0]!.created_at,
          )
        : null;
    const daysSinceLastBackup =
      latestBackupAt !== null
        ? Math.floor(
            (Date.now() - new Date(latestBackupAt).getTime()) / 86400000,
          )
        : null;
    const hasBackupRisk =
      backupCount === 0 ||
      (daysSinceLastBackup !== null && daysSinceLastBackup > 7);
    const diskUsedPercent = diskUtil?.used_percent ?? null;
    const hasDiskRisk = diskUsedPercent !== null && diskUsedPercent > 80;
    const riskScore = (hasBackupRisk ? 2 : 0) + (hasDiskRisk ? 1 : 0);

    return {
      ...project,
      backups,
      diskConfig,
      diskUtil,
      backupCount,
      latestBackupAt,
      daysSinceLastBackup,
      hasBackupRisk,
      diskUsedPercent,
      hasDiskRisk,
      riskScore,
    };
  });
}

function sortAuditResults(projects: AuditedProject[]): AuditedProject[] {
  return [...projects].sort((a, b) => {
    if (b.riskScore !== a.riskScore) return b.riskScore - a.riskScore;
    return a.name.localeCompare(b.name);
  });
}

// ─── Output helpers ──────────────────────────────────────────────

function buildBackupHealthTable(shown: AuditedProject[]): string {
  const headers = [
    "Project",
    "Ref",
    "Region",
    "Backup Count",
    "Latest Backup",
    "Days Since Backup",
    "Backup Risk",
  ];
  const rows: Record<string, string>[] = shown.map((p) => ({
    "Project": p.name,
    "Ref": p.ref,
    "Region": p.region,
    "Backup Count": String(p.backupCount),
    "Latest Backup": p.latestBackupAt ?? "N/A",
    "Days Since Backup":
      p.daysSinceLastBackup !== null ? String(p.daysSinceLastBackup) : "N/A",
    "Backup Risk": p.hasBackupRisk ? "YES" : "NO",
  }));
  return `## Fleet Backup Health\n\n${formatCSV(headers, rows)}`;
}

function buildDiskProvisioningTable(shown: AuditedProject[]): string {
  const headers = [
    "Project",
    "Ref",
    "Disk Size (GB)",
    "Disk Type",
    "Util %",
    "Disk Risk",
  ];
  const rows: Record<string, string>[] = shown.map((p) => ({
    "Project": p.name,
    "Ref": p.ref,
    "Disk Size (GB)": p.diskConfig ? String(p.diskConfig.size_gb) : "N/A",
    "Disk Type": p.diskConfig?.disk_type ?? "N/A",
    "Util %": p.diskUsedPercent !== null ? String(p.diskUsedPercent) : "N/A",
    "Disk Risk": p.hasDiskRisk ? "YES" : "NO",
  }));
  return `## Disk Provisioning\n\n${formatCSV(headers, rows)}`;
}

function buildAtRiskList(atRiskProjects: AuditedProject[]): string {
  if (atRiskProjects.length === 0) return "## At-Risk Projects\n\nNone";
  const items = atRiskProjects.map(
    (p) => `- ${p.name} (${p.ref}) — riskScore=${p.riskScore}`,
  );
  return `## At-Risk Projects\n\n${items.join("\n")}`;
}

function buildHints(
  filteredProjects: ProjectItem[],
  auditedProjects: AuditedProject[],
  atRiskProjects: AuditedProject[],
): string[] {
  const hints: string[] = [
    "Backup risk is flagged when a project has 0 backups or the latest backup is older than 7 days.",
    "Disk risk is flagged when disk utilization (used_percent) exceeds 80%.",
    "Disk utilization data is sourced from GET /v1/projects/{ref}/config/disk/util and may be unavailable (null) for paused or restricted projects.",
  ];
  if (atRiskProjects.length > 0) {
    hints.push(
      `${atRiskProjects.length} projects are at risk — review backup gaps and disk utilization immediately.`,
    );
  }
  const noBackupCount = auditedProjects.filter((p) => p.backupCount === 0).length;
  if (noBackupCount > 0) {
    hints.push(
      `${noBackupCount} projects have no backups — PITR is not possible for these projects.`,
    );
  }
  const diskRiskCount = auditedProjects.filter((p) => p.hasDiskRisk).length;
  if (diskRiskCount > 0) {
    hints.push(
      `${diskRiskCount} projects have disk utilization above 80% — consider scaling disk or enabling autoscale.`,
    );
  }
  if (filteredProjects.length === 0) {
    hints.push(
      "No projects matched the provided filters. Verify project_refs or org_id values.",
    );
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const fleetDbAuditHandler= async (rawParams: Record<string, unknown>, ctx: ToolContext<SupabaseProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as FleetDbAuditParams;

  // Step 1: Fetch all projects (c1)
  const allProjects = await fetchProjects(ctx);

  // Step 1b: Filter projects (t1)
  const filteredProjects = filterProjects(allProjects, params);

  // Step 2: Fetch per-project data in parallel (c2, c3, c4)
  const maps = await fetchPerProjectData(ctx, filteredProjects);

  // Step 3: Merge and compute derived fields (t2–t5)
  const auditedProjects = computeAuditedProjects(filteredProjects, maps);

  // Step 4: Sort by riskScore DESC, then name ASC (t6)
  const sortedAuditResults = sortAuditResults(auditedProjects);

  // Step 5: Group into at-risk and healthy (t7)
  const atRiskProjects = sortedAuditResults.filter((p) => p.riskScore > 0);
  const healthyProjects = sortedAuditResults.filter((p) => p.riskScore === 0);

  // Step 6: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = sortedAuditResults.length;
  const shown = sortedAuditResults.slice(0, maxResults);

  const contextLine = `Audited ${total} projects — ${atRiskProjects.length} at risk, ${healthyProjects.length} healthy`;
  const content = [
    contextLine,
    "",
    buildBackupHealthTable(shown),
    "",
    buildDiskProvisioningTable(shown),
    "",
    buildAtRiskList(atRiskProjects),
  ].join("\n");

  const { content: trimmed, pagination } = enforceTokenBudget(
    content,
    budget,
    total,
    shown.length,
    0,
  );

  // Step 7: Hints
  const hints = buildHints(filteredProjects, auditedProjects, atRiskProjects);

  return { content: trimmed, hints, pagination };
};

void FleetDbAuditInput;
