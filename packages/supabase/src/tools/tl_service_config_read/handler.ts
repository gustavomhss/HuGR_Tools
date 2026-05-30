import type { ToolContext } from "@hugr/kernel/tool";
import type { ToolResult } from "../../types/index.js";
import type { SupabaseProvider } from "../../adapter/client.js";
import { ServiceConfigReadInput } from "./schema.js";
import type {
  ServiceConfigReadParams,
  PostgRESTConfigResponse,
  RealtimeConfigResponse,
} from "./types.js";
import { enforceTokenBudget, getTokenBudget } from "../../adapter/supabase-output.js";
import { noDataError } from "../../adapter/supabase-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchPostgRESTConfig(
  ctx: ToolContext<SupabaseProvider>,
  params: { ref: string },
): Promise<PostgRESTConfigResponse> {
  return ctx.provider.supabase.get<PostgRESTConfigResponse>(
    `/v1/projects/${params.ref}/postgrest`,
  );
}

async function fetchRealtimeConfig(
  ctx: ToolContext<SupabaseProvider>,
  params: { ref: string },
): Promise<RealtimeConfigResponse> {
  return ctx.provider.supabase.get<RealtimeConfigResponse>(
    `/v1/projects/${params.ref}/config/realtime`,
  );
}

// ─── Format helpers ──────────────────────────────────────────────

function formatKVSection(title: string, pairs: Array<[string, string]>): string {
  const lines = [`## ${title}`];
  for (const [key, value] of pairs) {
    lines.push(`${key}: ${value}`);
  }
  return lines.join("\n");
}

function buildPostgRESTKVPairs(cfg: PostgRESTConfigResponse): Array<[string, string]> {
  return [
    ["db_schema", cfg.db_schema ?? "(not set)"],
    ["db_anon_role", cfg.db_anon_role ?? "(not set)"],
    ["db_extra_search_path", cfg.db_extra_search_path ?? "(not set)"],
    [
      "max_rows",
      cfg.max_rows !== null && cfg.max_rows !== undefined
        ? String(cfg.max_rows)
        : "(not set)",
    ],
    [
      "db_pool",
      cfg.db_pool !== null && cfg.db_pool !== undefined
        ? String(cfg.db_pool)
        : "(not set)",
    ],
    ["jwt_secret", cfg.jwt_secret ?? "(not set)"],
  ];
}

function buildRealtimeKVPairs(cfg: RealtimeConfigResponse): Array<[string, string]> {
  const pairs: Array<[string, string]> = [
    ["enabled", String(cfg.enabled)],
    [
      "max_concurrent_users",
      cfg.max_concurrent_users !== null && cfg.max_concurrent_users !== undefined
        ? String(cfg.max_concurrent_users)
        : "(not set)",
    ],
  ];
  if (cfg.broadcast) {
    pairs.push(["broadcast.ack", String(cfg.broadcast.ack)]);
    pairs.push(["broadcast.self", String(cfg.broadcast.self)]);
  }
  if (cfg.presence) {
    pairs.push(["presence.enabled", String(cfg.presence.enabled)]);
  }
  if (cfg.postgres_changes) {
    pairs.push(["postgres_changes.enabled", String(cfg.postgres_changes.enabled)]);
  }
  pairs.push(["ip_version", cfg.ip_version ?? "(not set)"]);
  return pairs;
}

// ─── Handler ─────────────────────────────────────────────────────

export const serviceConfigReadHandler= async (rawParams: Record<string, unknown>, ctx: ToolContext<SupabaseProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as ServiceConfigReadParams;

  // Step 1: Fetch data in parallel (Tier B — Promise.allSettled)
  const [r1, r2] = await Promise.allSettled([
    fetchPostgRESTConfig(ctx, params),
    fetchRealtimeConfig(ctx, params),
  ]);

  // FAIL_FAST: both calls are CRITICAL — re-throw on any failure
  if (r1.status === "rejected") throw r1.reason;
  if (r2.status === "rejected") throw r2.reason;

  // Step 2: Extract (t1, t2)
  const postgrestConfig = r1.value;
  const realtimeConfig = r2.value;

  if (!postgrestConfig) {
    throw noDataError("PostgRESTConfig", `project ${params.ref}`);
  }

  // Step 3: Format output — two KV_PAIRS sections (t3 merge → two sections)
  const budget = getTokenBudget("concise", ctx.env);
  const contextLine = `Service configuration for project ${params.ref}`;

  const postgrestSection = formatKVSection(
    "PostgREST Configuration",
    buildPostgRESTKVPairs(postgrestConfig),
  );
  const realtimeSection = formatKVSection(
    "Realtime Configuration",
    buildRealtimeKVPairs(realtimeConfig),
  );

  const content = `${contextLine}\n\n${postgrestSection}\n\n${realtimeSection}`;
  const totalSections = 2;

  const { content: trimmed, pagination } = enforceTokenBudget(
    content,
    budget,
    totalSections,
    totalSections,
    0,
  );

  // Step 4: Build hints
  const hints: string[] = [
    "PostgREST db_schema controls which Postgres schemas are exposed via the auto-generated REST API.",
    "Realtime service configuration changes (broadcast, presence, postgres_changes) take effect without a project restart.",
    "db_pool sets the maximum number of PostgREST server-side database connections per instance.",
  ];

  if (realtimeConfig.enabled === false) {
    hints.push(
      "Realtime service is currently disabled for this project — broadcast, presence, and postgres_changes features are unavailable.",
    );
  }

  if (
    realtimeConfig.postgres_changes &&
    realtimeConfig.postgres_changes.enabled === false
  ) {
    hints.push(
      "Realtime postgres_changes is disabled — database change listeners will not receive events from this project.",
    );
  }

  if (
    postgrestConfig.max_rows !== undefined &&
    postgrestConfig.max_rows !== null &&
    postgrestConfig.max_rows < 1000
  ) {
    hints.push(
      `PostgREST max_rows is set to ${postgrestConfig.max_rows} — this low value may silently truncate API query responses.`,
    );
  }

  // Step 5: Return
  return { content: trimmed, hints, pagination };
};

void ServiceConfigReadInput;
