import type { ToolContext } from "@hugr/kernel/tool";
import type { ToolResult } from "../../types/index.js";
import type { SupabaseProvider } from "../../adapter/client.js";
import { ReplicaScaleReadinessInput } from "./schema.js";
import type {
  ReplicaScaleReadinessParams,
  ProjectResponse,
  PgbouncerConfigResponse,
  PostgresConfigResponse,
  Prerequisite,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/supabase-output.js";
import { noDataError } from "../../adapter/supabase-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchProject(
  ctx: ToolContext<SupabaseProvider>,
  params: { project_ref: string },
): Promise<ProjectResponse> {
  return ctx.provider.supabase.get<ProjectResponse>(`/v1/projects/${params.project_ref}`);
}

async function fetchPgbouncerConfig(
  ctx: ToolContext<SupabaseProvider>,
  params: { project_ref: string },
): Promise<PgbouncerConfigResponse> {
  return ctx.provider.supabase.get<PgbouncerConfigResponse>(
    `/v1/projects/${params.project_ref}/config/database/pgbouncer`,
  );
}

async function fetchPostgresConfig(
  ctx: ToolContext<SupabaseProvider>,
  params: { project_ref: string },
): Promise<PostgresConfigResponse> {
  return ctx.provider.supabase.get<PostgresConfigResponse>(
    `/v1/projects/${params.project_ref}/config/database/postgres`,
  );
}

// ─── Compute helpers ─────────────────────────────────────────────

function computePrerequisites(
  project: ProjectResponse,
  poolerConfig: PgbouncerConfigResponse,
  postgresConfig: PostgresConfigResponse | null,
): Prerequisite[] {
  const prerequisites: Prerequisite[] = [];

  // Check 1: project_health
  if (project.status === "ACTIVE_HEALTHY") {
    prerequisites.push({ id: "project_health", label: "Project Status", status: "PASS", message: "Project is healthy" });
  } else {
    prerequisites.push({ id: "project_health", label: "Project Status", status: "FAIL", message: `Project status is ${project.status} — must be ACTIVE_HEALTHY to add a read replica` });
  }

  // Check 2: pool_mode
  if (poolerConfig.pool_mode === "transaction") {
    prerequisites.push({ id: "pool_mode", label: "Pooler Mode", status: "PASS", message: "Pool mode is transaction — optimal for read replica routing" });
  } else if (poolerConfig.pool_mode === "session") {
    prerequisites.push({ id: "pool_mode", label: "Pooler Mode", status: "WARNING", message: "Pool mode is session — transaction mode is recommended for read replica workloads" });
  } else {
    prerequisites.push({ id: "pool_mode", label: "Pooler Mode", status: "WARNING", message: "Pool mode is not configured" });
  }

  // Check 3: pool_size
  if (poolerConfig.pool_size >= 10) {
    prerequisites.push({ id: "pool_size", label: "Pool Size", status: "PASS", message: `Pool size is ${poolerConfig.pool_size} — sufficient headroom for replica connections` });
  } else if (poolerConfig.pool_size > 0) {
    prerequisites.push({ id: "pool_size", label: "Pool Size", status: "WARNING", message: `Pool size is ${poolerConfig.pool_size} — minimum 10 recommended when adding read replicas` });
  } else {
    prerequisites.push({ id: "pool_size", label: "Pool Size", status: "FAIL", message: "Pool size is 0 or unset — must be configured before adding a replica" });
  }

  // Check 4: max_connections
  if (postgresConfig !== null && postgresConfig.max_connections >= 25) {
    prerequisites.push({ id: "max_connections", label: "Max Connections", status: "PASS", message: `max_connections is ${postgresConfig.max_connections} — sufficient for replica connection overhead` });
  } else if (postgresConfig !== null && postgresConfig.max_connections < 25) {
    prerequisites.push({ id: "max_connections", label: "Max Connections", status: "WARNING", message: `max_connections is ${postgresConfig.max_connections} — replicas consume additional connection slots; consider increasing` });
  } else {
    prerequisites.push({ id: "max_connections", label: "Max Connections", status: "WARNING", message: "Could not retrieve postgres config — max_connections not verified" });
  }

  return prerequisites;
}

function computeVerdict(prerequisites: Prerequisite[]): {
  verdict: "READY" | "NOT_READY" | "NEEDS_REVIEW";
  failCount: number;
  warningCount: number;
} {
  const failCount = prerequisites.filter((p) => p.status === "FAIL").length;
  const warningCount = prerequisites.filter((p) => p.status === "WARNING").length;
  const verdict: "READY" | "NOT_READY" | "NEEDS_REVIEW" =
    failCount > 0 ? "NOT_READY" : warningCount > 0 ? "NEEDS_REVIEW" : "READY";
  return { verdict, failCount, warningCount };
}

function formatPoolerTable(poolerConfig: PgbouncerConfigResponse): string {
  const headers = ["Setting", "Value", "Recommended"];
  const rows: Record<string, string>[] = [
    { "Setting": "pool_mode", "Value": poolerConfig.pool_mode ?? "—", "Recommended": "transaction" },
    { "Setting": "pool_size", "Value": String(poolerConfig.pool_size ?? 0), "Recommended": ">= 10" },
    { "Setting": "max_client_conn", "Value": String(poolerConfig.max_client_conn ?? "—"), "Recommended": "—" },
    { "Setting": "default_pool_size", "Value": String(poolerConfig.default_pool_size ?? "—"), "Recommended": "—" },
    { "Setting": "pgbouncer_enabled", "Value": String(poolerConfig.pgbouncer_enabled ?? false), "Recommended": "true" },
  ];
  return formatCSV(headers, rows);
}

function formatPrerequisitesTable(prerequisites: Prerequisite[]): string {
  const headers = ["Check", "Status", "Notes"];
  const rows: Record<string, string>[] = prerequisites.map((p) => ({
    "Check": p.label,
    "Status": p.status,
    "Notes": p.message,
  }));
  return formatCSV(headers, rows);
}

// ─── Handler ─────────────────────────────────────────────────────

export const replicaScaleReadinessHandler= async (rawParams: Record<string, unknown>, ctx: ToolContext<SupabaseProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as ReplicaScaleReadinessParams;

  // Step 1: Fetch c1 (CRITICAL — must succeed before c2/c3)
  const project = await fetchProject(ctx, params);
  if (!project) {
    throw noDataError("Project", `project ref ${params.project_ref}`);
  }

  // Step 2: Fetch c2 and c3 in parallel (both depend only on c1)
  const [r2, r3] = await Promise.allSettled([
    fetchPgbouncerConfig(ctx, params),
    fetchPostgresConfig(ctx, params),
  ]);

  // c2 is CRITICAL — raise if failed
  if (r2.status === "rejected") {
    throw r2.reason as unknown as Error;
  }
  const poolerConfig = r2.value;

  // c3 is ENRICHMENT — degrade gracefully if failed
  const postgresConfig: PostgresConfigResponse | null =
    r3.status === "fulfilled" ? r3.value : null;

  // Step 3: Transform
  const prerequisites = computePrerequisites(project, poolerConfig, postgresConfig);
  const { verdict, failCount, warningCount } = computeVerdict(prerequisites);

  // Step 4: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = prerequisites.length;
  const shownPrereqs = prerequisites.slice(0, maxResults);

  const passCount = prerequisites.filter((p) => p.status === "PASS").length;
  const contextLine = `Read replica scale readiness for project ${params.project_ref} — verdict: ${verdict}`;

  const kvVerdict = [
    `Verdict: ${verdict}`,
    `Checks Passed: ${passCount}`,
    `Checks Failed: ${failCount}`,
    `Checks With Warnings: ${warningCount}`,
  ].join("\n");

  const kvProject = [
    `Project: ${project.name} (${project.ref})`,
    `Status: ${project.status}`,
    `Region: ${project.region}`,
    `DB Version: ${project.db_version}`,
  ].join("\n");

  const content = [
    contextLine,
    "",
    "## Readiness Verdict",
    kvVerdict,
    "",
    "## Project State",
    kvProject,
    "",
    "## Pooler Configuration",
    formatPoolerTable(poolerConfig),
    "",
    "## Prerequisites Checklist",
    formatPrerequisitesTable(shownPrereqs),
  ].join("\n");

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, total, shownPrereqs.length, 0,
  );

  // Step 5: Hints
  const hints: string[] = [
    "Read replicas require the project to be in ACTIVE_HEALTHY status before setup.",
    "Transaction pool mode (pool_mode=transaction) is recommended for read replica workloads; session mode can cause connection routing inefficiencies.",
    "Adding a read replica increases connection count against max_connections — ensure at least 25 additional connections of headroom.",
  ];

  if (verdict === "READY") {
    hints.push(`All prerequisites pass — project is ready for read replica scale-up via POST /v1/projects/${params.project_ref}/read-replicas/setup.`);
  }
  if (verdict === "NOT_READY") {
    hints.push(`${failCount} prerequisite(s) failed — resolve all FAIL items before proceeding with replica provisioning.`);
  }
  if (verdict === "NEEDS_REVIEW") {
    hints.push(`${warningCount} prerequisite(s) have warnings — replica setup may proceed but review flagged settings to avoid degraded performance.`);
  }
  if (poolerConfig.pool_mode === "session") {
    hints.push(`Switch pgBouncer to transaction mode via PATCH /v1/projects/${params.project_ref}/config/database/pgbouncer before adding a read replica.`);
  }
  if (postgresConfig === null) {
    hints.push("Partial data: postgres config API unavailable — max_connections not verified.");
  }

  return { content: trimmed, hints, pagination };
};

void ReplicaScaleReadinessInput;
