import type { ToolContext } from "@hugr/kernel/tool";
import type { ToolResult } from "../../types/index.js";
import type { SupabaseProvider } from "../../adapter/client.js";
import { ConnectionPoolDiagnosticsInput } from "./schema.js";
import type {
  ConnectionPoolDiagnosticsParams,
  ProjectInfo,
  PgBouncerConfig,
  PoolerConfig,
  RootCauseClassification,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../adapter/supabase-output.js";
import { noDataError } from "../../adapter/supabase-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchProject(
  ctx: ToolContext<SupabaseProvider>,
  params: { project_ref: string },
): Promise<ProjectInfo> {
  return ctx.provider.supabase.get<ProjectInfo>(`/v1/projects/${params.project_ref}`);
}

async function fetchPgbouncerConfig(
  ctx: ToolContext<SupabaseProvider>,
  params: { project_ref: string },
): Promise<PgBouncerConfig> {
  return ctx.provider.supabase.get<PgBouncerConfig>(
    `/v1/projects/${params.project_ref}/config/database/pgbouncer`,
  );
}

async function fetchPoolerConfig(
  ctx: ToolContext<SupabaseProvider>,
  params: { project_ref: string },
): Promise<PoolerConfig> {
  return ctx.provider.supabase.get<PoolerConfig>(
    `/v1/projects/${params.project_ref}/config/database/pooler`,
  );
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeRootCause(
  effectiveMaxConn: number | null,
  effectivePoolMode: string,
  effectivePoolSize: number | null,
  projectStatus: string,
): RootCauseClassification {
  if (effectiveMaxConn !== null && effectiveMaxConn < 100) {
    return {
      label: "CONFIG_LIMIT_MISCONFIGURED",
      recommendation:
        "Increase max_client_conn to at least 100; current value is too low for production workloads",
    };
  }
  if (effectivePoolMode === "session" && effectivePoolSize !== null && effectivePoolSize < 10) {
    return {
      label: "CONFIG_LIMIT_MISCONFIGURED",
      recommendation:
        "Increase default_pool_size above 10 or switch pool_mode to transaction to improve concurrency",
    };
  }
  if (effectiveMaxConn !== null && effectiveMaxConn >= 100 && projectStatus === "ACTIVE_HEALTHY") {
    return {
      label: "APPLICATION_CONNECTION_LEAK",
      recommendation:
        "Config limits appear adequate — audit application code for unreleased or long-held connections",
    };
  }
  return {
    label: "UNDETERMINED",
    recommendation:
      "Insufficient signal — collect pg_stat_activity data and review connection lifecycle in application logs",
  };
}

function buildPoolConfigRows(
  pgbouncer: PgBouncerConfig,
  pooler: PoolerConfig | null,
): Record<string, string>[] {
  return [
    {
      "Parameter": "pool_mode",
      "pgBouncer Value": String(pgbouncer.pool_mode),
      "Pooler Value": pooler ? String(pooler.pool_mode) : "N/A",
    },
    {
      "Parameter": "default_pool_size",
      "pgBouncer Value": String(pgbouncer.default_pool_size ?? "N/A"),
      "Pooler Value": pooler ? String(pooler.default_pool_size) : "N/A",
    },
    {
      "Parameter": "max_client_conn",
      "pgBouncer Value": String(pgbouncer.max_client_conn ?? "N/A"),
      "Pooler Value": pooler ? String(pooler.max_client_conn) : "N/A",
    },
    {
      "Parameter": "server_idle_timeout",
      "pgBouncer Value": String(pgbouncer.server_idle_timeout ?? "N/A"),
      "Pooler Value": "N/A",
    },
    {
      "Parameter": "pgbouncer_enabled",
      "pgBouncer Value": String(pgbouncer.pgbouncer_enabled),
      "Pooler Value": "N/A",
    },
  ];
}

// ─── Handler ─────────────────────────────────────────────────────

export const connectionPoolDiagnosticsHandler= async (rawParams: Record<string, unknown>, ctx: ToolContext<SupabaseProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as ConnectionPoolDiagnosticsParams;

  // ── Step 1: Fetch data ──────────────────────────────────────
  // c1: CRITICAL — fetch project info first; errors propagate directly
  const projectInfo = await fetchProject(ctx, params);
  if (!projectInfo?.ref) {
    throw noDataError("Project", `project ref ${params.project_ref}`);
  }

  // c2 (CRITICAL) + c3 (ENRICHMENT) in parallel
  const [r2, r3] = await Promise.allSettled([
    fetchPgbouncerConfig(ctx, params),
    fetchPoolerConfig(ctx, params),
  ]);

  if (r2.status === "rejected") {
    throw r2.reason as Error;
  }
  const pgbouncerConfig = r2.value;

  const poolerConfig = r3.status === "fulfilled" ? r3.value : null;
  const degraded: string[] = [];
  if (r3.status === "rejected") degraded.push("PoolerConfig");

  // ── Step 2: Transform ───────────────────────────────────────
  // t4: Merge — compute effective values (pgBouncer primary, pooler fallback)
  const effectiveMaxConn: number | null =
    (pgbouncerConfig.max_client_conn ?? poolerConfig?.max_client_conn) ?? null;
  const effectivePoolSize: number | null =
    (pgbouncerConfig.default_pool_size ?? poolerConfig?.default_pool_size) ?? null;
  const effectivePoolMode: string =
    pgbouncerConfig.pool_mode ?? poolerConfig?.pool_mode ?? "unknown";

  // t5: Compute root cause classification
  const rootCause = computeRootCause(
    effectiveMaxConn,
    effectivePoolMode,
    effectivePoolSize,
    projectInfo.status,
  );

  // ── Step 3: Format output ───────────────────────────────────
  const budget = getTokenBudget("concise", ctx.env);

  const contextLine = `Connection pool diagnostics for project ${params.project_ref} (${projectInfo.name}) — classification: ${rootCause.label}`;

  const projectStatusSection = [
    `## Project Status`,
    `Project: ${projectInfo.name} (${projectInfo.ref})`,
    `Status: ${projectInfo.status}`,
    `Region: ${projectInfo.region}`,
    `Database Version: ${projectInfo.db_version}`,
  ].join("\n");

  const headers = ["Parameter", "pgBouncer Value", "Pooler Value"];
  const rows = buildPoolConfigRows(pgbouncerConfig, poolerConfig);
  const poolConfigSection = `## Connection Pool Configuration\n${formatCSV(headers, rows)}`;

  const rootCauseSection = [
    `## Root Cause Classification`,
    `Label: ${rootCause.label}`,
    `Recommendation: ${rootCause.recommendation}`,
  ].join("\n");

  const content = [contextLine, projectStatusSection, poolConfigSection, rootCauseSection].join(
    "\n\n",
  );

  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

  // ── Step 4: Hints ───────────────────────────────────────────
  const hints: string[] = [
    "pgBouncer pool_mode values: 'transaction' (recommended for most apps), 'session' (required for prepared statements), 'statement' (single-statement sessions only).",
    "max_client_conn is the hard ceiling on simultaneous client connections to the pooler; default_pool_size controls server-side connections per pool to Postgres.",
    "Transaction mode allows far more concurrent clients than session mode for the same default_pool_size because server connections are released between statements.",
  ];

  if (rootCause.label === "CONFIG_LIMIT_MISCONFIGURED") {
    hints.push(`Config limit is likely too restrictive — ${rootCause.recommendation}`);
  }
  if (rootCause.label === "APPLICATION_CONNECTION_LEAK") {
    hints.push(`Pool config appears adequate — ${rootCause.recommendation}`);
  }
  if (pgbouncerConfig.pool_mode === "session") {
    hints.push(
      "Session mode detected — each client holds a server connection for the full session duration, reducing effective concurrency. Consider switching to transaction mode if prepared statements are not required.",
    );
  }
  if (projectInfo.status !== "ACTIVE_HEALTHY") {
    hints.push(
      `Project status is ${projectInfo.status} — connection pool exhaustion may be a symptom of broader project health degradation rather than a config or leak issue.`,
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};

void ConnectionPoolDiagnosticsInput;
