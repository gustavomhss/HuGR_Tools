import type { ToolContext } from "@hugr/kernel/tool";
import type { ToolResult } from "../../types/index.js";
import type { SupabaseProvider } from "../../adapter/client.js";
import { SchemaDeployGateInput } from "./schema.js";
import type { SchemaDeployGateParams, MigrationItem, PoolerConfig, BlockerItem, WarningItem } from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/supabase-output.js";
import { noDataError } from "../../adapter/supabase-errors.js";

// ─── Internal types ───────────────────────────────────────────────

interface ContentBuilderParams {
  params: SchemaDeployGateParams;
  verdict: "GO" | "WARNING" | "NO_GO";
  totalCount: number;
  appliedCount: number;
  failedCount: number;
  pendingCount: number;
  blockers: BlockerItem[];
  warnings: WarningItem[];
  shown: MigrationItem[];
  poolerConfig: PoolerConfig;
}

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchMigrations(
  ctx: ToolContext<SupabaseProvider>,
  params: { project_ref: string },
): Promise<MigrationItem[]> {
  return ctx.provider.supabase.get<MigrationItem[]>(
    `/v1/projects/${params.project_ref}/database/migrations`,
    {},
  );
}

async function fetchMigrationDetail(
  ctx: ToolContext<SupabaseProvider>,
  params: { project_ref: string; migration_version: string },
): Promise<MigrationItem> {
  return ctx.provider.supabase.get<MigrationItem>(
    `/v1/projects/${params.project_ref}/database/migrations/${params.migration_version}`,
    {},
  );
}

async function fetchPoolerConfig(
  ctx: ToolContext<SupabaseProvider>,
  params: { project_ref: string },
): Promise<PoolerConfig> {
  return ctx.provider.supabase.get<PoolerConfig>(
    `/v1/projects/${params.project_ref}/config/database/pooler`,
    {},
  );
}

// ─── Compute / Derive helpers ─────────────────────────────────────

function computeVerdict(
  failedCount: number,
  poolMode: string,
  pendingCount: number,
): "GO" | "WARNING" | "NO_GO" {
  if (failedCount > 0) return "NO_GO";
  if (poolMode === "statement" && pendingCount > 0) return "WARNING";
  return "GO";
}

function buildBlockers(migrations: MigrationItem[]): BlockerItem[] {
  return migrations
    .filter((m) => m.status === "failed")
    .map((m) => ({ version: m.version, name: m.name, status: m.status }));
}

function buildWarnings(poolMode: string): WarningItem[] {
  if (poolMode === "statement") {
    return [{ reason: "statement pooling mode may cause DDL migration failures", pool_mode: poolMode }];
  }
  return [];
}

function sortMigrations(migrations: MigrationItem[]): MigrationItem[] {
  return [...migrations]
    .sort((a, b) => {
      if (!a.applied_at && !b.applied_at) return 0;
      if (!a.applied_at) return 1;
      if (!b.applied_at) return -1;
      return b.applied_at.localeCompare(a.applied_at);
    })
    .slice(0, 20);
}

function buildHints(
  failedCount: number,
  pendingCount: number,
  totalCount: number,
  poolMode: string,
  projectRef: string,
): string[] {
  const hints: string[] = [
    "Migration status values: 'applied' = successfully applied to the database, 'failed' = apply attempt failed and blocks deployment",
    "Pool mode 'statement' may cause DDL migrations (CREATE TABLE, ALTER TABLE, etc.) to fail due to transaction handling constraints in pgBouncer",
    "A NO_GO verdict requires all failed migrations to be resolved or rolled back before deployment can proceed",
  ];
  if (failedCount > 0) {
    hints.push(`${failedCount} migration(s) in failed state — deployment is blocked until failed migrations are resolved or rolled back`);
  }
  if (poolMode === "statement") {
    hints.push("Pool mode is 'statement' — DDL migrations may require switching pgBouncer to 'transaction' or 'session' mode to apply safely");
  }
  if (pendingCount === 0 && failedCount === 0) {
    hints.push("No pending or failed migrations — schema is fully up to date and safe to deploy");
  }
  if (totalCount === 0) {
    hints.push(`No migration history found for this project — verify that migrations have been initialized for project ${projectRef}`);
  }
  return hints;
}

function buildContent(p: ContentBuilderParams): string {
  const ctxLine = `Project ${p.params.project_ref}: ${p.verdict} — ${p.pendingCount} pending, ${p.failedCount} failed of ${p.totalCount} total migrations | Pool mode: ${p.poolerConfig.pool_mode}`;
  const verdictLines = [
    "## Deploy Verdict",
    `Verdict: ${p.verdict}`,
    `Total Migrations: ${p.totalCount}`,
    `Applied: ${p.appliedCount}`,
    `Failed: ${p.failedCount}`,
    `Pending: ${p.pendingCount}`,
    ...(p.blockers.length > 0 ? [`Blockers: ${p.blockers.map((b) => b.version).join(", ")}`] : []),
    ...(p.warnings.length > 0 ? [`Warning: ${p.warnings[0]!.reason}`] : []),
  ].join("\n");
  const headers = ["Version", "Name", "Status", "Applied At"];
  const rows: Record<string, string>[] = p.shown.map((m) => ({
    "Version": m.version,
    "Name": m.name,
    "Status": m.status,
    "Applied At": m.applied_at ?? "—",
  }));
  const tableSection = p.shown.length > 0
    ? `## Migration History\n${formatCSV(headers, rows)}`
    : "## Migration History\n(no migrations)";
  const poolerLines = [
    "## Database Pooler Config",
    `Pool Mode: ${p.poolerConfig.pool_mode}`,
    `Pool Size: ${p.poolerConfig.pool_size}`,
    `Max Client Connections: ${p.poolerConfig.max_client_conn}`,
    `Default Pool Size: ${p.poolerConfig.default_pool_size}`,
  ].join("\n");
  return `${ctxLine}\n\n${verdictLines}\n\n${tableSection}\n\n${poolerLines}`;
}

// ─── Handler ──────────────────────────────────────────────────────

export const schemaDeployGateHandler= async (rawParams: Record<string, unknown>, ctx: ToolContext<SupabaseProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as SchemaDeployGateParams;

  // Step 1: Fetch c1 (migrations list) and c3 (pooler config) in parallel
  const [r1, r3] = await Promise.allSettled([
    fetchMigrations(ctx, params),
    fetchPoolerConfig(ctx, params),
  ]);

  if (r1.status === "rejected") throw noDataError("Migration", `project ${params.project_ref}`);
  if (r3.status === "rejected") throw noDataError("DatabaseConfig", `project ${params.project_ref}`);

  const migrations = r1.value;
  const poolerConfig = r3.value;

  // c2: conditional enrichment (SKIP_CALL_IF_NULL, RETURN_EMPTY on error)
  let migrationDetail: MigrationItem | null = null;
  if (params.migration_version) {
    try {
      migrationDetail = await fetchMigrationDetail(ctx, {
        project_ref: params.project_ref,
        migration_version: params.migration_version,
      });
    } catch (_e) {
      migrationDetail = null;
    }
  }

  // Step 2: Transform — t1: extract counts
  const totalCount = migrations.length;
  const appliedCount = migrations.filter((m) => m.status === "applied").length;
  const failedCount = migrations.filter((m) => m.status === "failed").length;
  const pendingCount = migrations.filter((m) => m.status !== "applied" && m.status !== "failed").length;

  // t2: enrich with sql if requested version detail is available
  const enrichedItems: MigrationItem[] = migrations.map((m) => ({ ...m }));
  if (params.migration_version && migrationDetail?.sql) {
    const idx = enrichedItems.findIndex((m) => m.version === params.migration_version);
    if (idx !== -1) {
      enrichedItems[idx] = { ...enrichedItems[idx]!, sql: migrationDetail.sql };
    }
  }

  // t4: compute verdict, blockers, warnings; t5: sort migrations
  const verdict = computeVerdict(failedCount, poolerConfig.pool_mode, pendingCount);
  const blockers = buildBlockers(enrichedItems);
  const warnings = buildWarnings(poolerConfig.pool_mode);
  const sortedMigrations = sortMigrations(enrichedItems);

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const shown = sortedMigrations.slice(0, maxResults);

  const content = buildContent({
    params, verdict, totalCount, appliedCount, failedCount, pendingCount,
    blockers, warnings, shown, poolerConfig,
  });

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, totalCount, shown.length, 0,
  );

  // Step 4: Hints
  const hints = buildHints(
    failedCount, pendingCount, totalCount, poolerConfig.pool_mode, params.project_ref,
  );

  return { content: trimmed, hints, pagination };
};

void SchemaDeployGateInput;
