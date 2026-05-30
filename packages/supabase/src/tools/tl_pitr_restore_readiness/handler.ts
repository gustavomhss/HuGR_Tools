// ─── Imports ─────────────────────────────────────────────────────

import type { ToolContext } from "@hugr/kernel/tool";
import type { ToolResult } from "../../types/index.js";
import type { SupabaseProvider } from "../../adapter/client.js";
import { PitrRestoreReadinessInput } from "./schema.js";
import type {
  PitrRestoreReadinessParams,
  ProjectResponse,
  BackupsResponse,
  BackupEntry,
  DatabaseQueryResponse,
  ConnectionRow,
  ProjectSummary,
  BackupSummary,
  ConnectionSummary,
  ReadinessVerdict,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/supabase-output.js";
import { noDataError } from "../../adapter/supabase-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchProject(
  ctx: ToolContext<SupabaseProvider>,
  params: { project_ref: string },
): Promise<ProjectResponse> {
  return ctx.provider.supabase.get<ProjectResponse>(`/v1/projects/${params.project_ref}`);
}

async function fetchDatabaseBackups(
  ctx: ToolContext<SupabaseProvider>,
  params: { project_ref: string },
): Promise<BackupsResponse> {
  return ctx.provider.supabase.get<BackupsResponse>(
    `/v1/projects/${params.project_ref}/database/backups`,
  );
}

async function fetchConnectionStats(
  ctx: ToolContext<SupabaseProvider>,
  params: { project_ref: string },
): Promise<DatabaseQueryResponse> {
  return ctx.provider.supabase.post<DatabaseQueryResponse>(
    `/v1/projects/${params.project_ref}/database/query/read-only`,
    {
      query:
        "SELECT state, count(*)::int AS connection_count FROM pg_stat_activity GROUP BY state ORDER BY count(*) DESC",
    },
  );
}

// ─── Transform helpers ────────────────────────────────────────────

function mapStatusLabel(status: string): string {
  const map: Record<string, string> = {
    ACTIVE_HEALTHY: "Healthy",
    INACTIVE: "Inactive",
    COMING_UP: "Starting",
    GOING_DOWN: "Pausing",
    PAUSING_AND_RESTORING: "Restoring/Pausing",
  };
  return map[status] ?? status;
}

function extractProjectSummary(project: ProjectResponse): ProjectSummary {
  return {
    ref: project.ref,
    name: project.name,
    status_raw: project.status,
    status_label: mapStatusLabel(project.status),
    region: project.region,
    db_version: project.db_version,
    created_at: project.created_at,
  };
}

function extractBackupSummary(response: BackupsResponse): BackupSummary {
  const pitr_enabled = response.pitr_enabled ?? false;
  const successful_backups = (response.backups ?? [])
    .filter((b) => b.status === "SUCCESS")
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  return {
    pitr_enabled,
    successful_backups,
    latest_backup: successful_backups[0] ?? null,
    oldest_backup: successful_backups[successful_backups.length - 1] ?? null,
    backup_count: successful_backups.length,
  };
}

function extractConnectionSummary(response: DatabaseQueryResponse | null): ConnectionSummary {
  const rows: ConnectionRow[] = response?.rows ?? [];
  const activeRow = rows.find((r) => r.state === "active");
  const idleRow = rows.find((r) => r.state === "idle");
  return {
    active_connections: activeRow?.connection_count ?? 0,
    idle_connections: idleRow?.connection_count ?? 0,
    total_connections: rows.reduce((sum, r) => sum + r.connection_count, 0),
    data_available: rows.length > 0,
    rows,
  };
}

// ─── Compute helpers ──────────────────────────────────────────────

function computeReadinessVerdict(
  project: ProjectSummary,
  backup: BackupSummary,
  target_restore_time: string | null | undefined,
): ReadinessVerdict {
  const blockers: string[] = [];

  if (project.status_raw !== "ACTIVE_HEALTHY") {
    blockers.push(`Project is not in healthy state (current: ${project.status_raw})`);
  }
  if (!backup.pitr_enabled) {
    blockers.push("PITR is not enabled for this project");
  }
  if (backup.backup_count === 0) {
    blockers.push("No successful backups available");
  }
  if (target_restore_time) {
    const targetDt = new Date(target_restore_time);
    if (backup.oldest_backup !== null && targetDt < new Date(backup.oldest_backup.created_at)) {
      blockers.push(
        `Target restore time ${target_restore_time} is before earliest available backup (${backup.oldest_backup.created_at})`,
      );
    } else if (backup.latest_backup !== null && targetDt > new Date(backup.latest_backup.created_at)) {
      blockers.push(
        `Target restore time ${target_restore_time} is after latest available backup (${backup.latest_backup.created_at})`,
      );
    }
  }

  return { verdict: blockers.length === 0 ? "READY" : "NOT_READY", blockers };
}

// ─── Format helpers ───────────────────────────────────────────────

function formatVerdictSection(verdict: ReadinessVerdict): string {
  const blockerLines =
    verdict.blockers.length === 0
      ? "  (none)"
      : verdict.blockers.map((b) => `  - ${b}`).join("\n");
  return [
    "## Restore Readiness Verdict",
    `Verdict: ${verdict.verdict}`,
    `Blockers: ${verdict.blockers.length}`,
    "",
    "Blocker Details:",
    blockerLines,
  ].join("\n");
}

function formatProjectSection(project: ProjectSummary, backup: BackupSummary): string {
  return [
    "## Project Status",
    `Name: ${project.name}`,
    `Ref: ${project.ref}`,
    `Status: ${project.status_label} (${project.status_raw})`,
    `Region: ${project.region}`,
    `DB Version: ${project.db_version}`,
    `PITR Enabled: ${String(backup.pitr_enabled)}`,
    `Successful Backups: ${backup.backup_count}`,
    `Created At: ${project.created_at}`,
  ].join("\n");
}

function formatBackupTable(backups: BackupEntry[], maxResults: number): string {
  if (backups.length === 0) {
    return "## Backup Availability (Latest 10)\n(No successful backups found)";
  }
  const shown = backups.slice(0, maxResults);
  const headers = ["ID", "Status", "Created At", "Size (MB)"];
  const rows: Record<string, string>[] = shown.map((b) => ({
    "ID": b.id,
    "Status": b.status,
    "Created At": b.created_at,
    "Size (MB)": (b.size_bytes / 1048576).toFixed(2),
  }));
  return `## Backup Availability (Latest 10)\n${formatCSV(headers, rows)}`;
}

function formatConnectionTable(conn: ConnectionSummary): string {
  if (!conn.data_available) {
    return "## Active Database Connections\n(Data unavailable — database may be unreachable)";
  }
  const headers = ["Connection State", "Count"];
  const rows: Record<string, string>[] = conn.rows.map((r) => ({
    "Connection State": r.state,
    "Count": String(r.connection_count),
  }));
  return `## Active Database Connections\n${formatCSV(headers, rows)}`;
}

function buildHints(
  verdict: ReadinessVerdict,
  backup: BackupSummary,
  conn: ConnectionSummary,
  degraded: string[],
): string[] {
  const hints: string[] = [
    "PITR restore terminates all active connections and makes the database temporarily unavailable during the operation.",
    "Restore operations are irreversible; verify the target restore time before proceeding.",
    "Project must be in ACTIVE_HEALTHY status for a restore to succeed.",
    "Backup window coverage depends on the PITR retention period configured in project billing settings.",
    "The connection data is sourced from pg_stat_activity; it reflects state at the moment of the query, not a continuous snapshot.",
  ];

  if (verdict.verdict === "NOT_READY") {
    hints.push(
      `Restore is blocked by ${verdict.blockers.length} issue(s): ${verdict.blockers.join("; ")}`,
    );
  }
  if (conn.active_connections > 0) {
    hints.push(
      `${conn.active_connections} active connection(s) will be forcibly terminated when the restore begins.`,
    );
  }
  if (!backup.pitr_enabled) {
    hints.push(
      "PITR is disabled. Enable Point-in-Time Recovery in the project billing/add-ons settings to unlock restore capabilities.",
    );
  }
  if (backup.backup_count === 0) {
    hints.push(
      "No successful backups found. Verify that the backup process is configured and has completed at least one successful run.",
    );
  }
  if (!conn.data_available) {
    hints.push(
      "Active connection data could not be retrieved (database may be unreachable). Proceed with caution — manual connection drain may be required before restore.",
    );
  }
  if (verdict.verdict === "READY" && backup.latest_backup !== null) {
    hints.push(
      `Project is ready for PITR restore. Latest available backup: ${backup.latest_backup.created_at}.`,
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const pitrRestoreReadinessHandler= async (rawParams: Record<string, unknown>, ctx: ToolContext<SupabaseProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as PitrRestoreReadinessParams;

  // ── Step 1: Fetch c1 (CRITICAL, sequential) ────────────────
  const project = await fetchProject(ctx, params);

  // ── Step 2: Fetch c2 and c3 in parallel ───────────────────
  const [r2, r3] = await Promise.allSettled([
    fetchDatabaseBackups(ctx, params),
    fetchConnectionStats(ctx, params),
  ]);

  if (r2.status === "rejected") throw r2.reason as Error;

  const backupsResponse = r2.value;
  const connectionResponse = r3.status === "fulfilled" ? r3.value : null;
  const degraded: string[] = [];
  if (r3.status === "rejected") degraded.push("DatabaseQuery");

  // ── Step 3: Transform ──────────────────────────────────────
  const projectSummary = extractProjectSummary(project);
  const backupSummary = extractBackupSummary(backupsResponse);
  const connectionSummary = extractConnectionSummary(connectionResponse);

  if (backupSummary.backup_count === 0 && backupSummary.pitr_enabled) {
    throw noDataError("DatabaseBackup", `project ${params.project_ref}`);
  }

  const verdict = computeReadinessVerdict(
    projectSummary,
    backupSummary,
    params.target_restore_time,
  );

  // ── Step 4: Format output ──────────────────────────────────
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = backupSummary.successful_backups.length;

  const contextLine = `PITR restore readiness for project ${params.project_ref} — ${backupSummary.backup_count} successful backups available, verdict: ${verdict.verdict}`;

  const content = [
    contextLine,
    formatVerdictSection(verdict),
    formatProjectSection(projectSummary, backupSummary),
    formatBackupTable(backupSummary.successful_backups, maxResults),
    formatConnectionTable(connectionSummary),
  ].join("\n\n");

  const { content: trimmed, pagination } = enforceTokenBudget(
    content,
    budget,
    total,
    Math.min(total, maxResults),
    0,
  );

  // ── Step 5: Hints ──────────────────────────────────────────
  const hints = buildHints(verdict, backupSummary, connectionSummary, degraded);

  return { content: trimmed, hints, pagination };
};

void PitrRestoreReadinessInput;
