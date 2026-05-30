import type { ToolContext } from "@hugr/kernel/tool";
import type { ToolResult } from "../../types/index.js";
import type { SupabaseProvider } from "../../adapter/client.js";
import { EdgeDeployReadinessInput } from "./schema.js";
import type {
  EdgeDeployReadinessParams,
  EdgeFunctionItem,
  EdgeFunctionDetail,
  SecretItem,
  FunctionReadiness,
  DeployVerdict,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/supabase-output.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchFunctions(
  ctx: ToolContext<SupabaseProvider>,
  params: EdgeDeployReadinessParams,
): Promise<EdgeFunctionItem[]> {
  return ctx.provider.supabase.get<EdgeFunctionItem[]>(`/v1/projects/${params.ref}/functions`);
}

async function fetchFunction(
  ctx: ToolContext<SupabaseProvider>,
  ref: string,
  functionSlug: string,
): Promise<EdgeFunctionDetail> {
  return ctx.provider.supabase.get<EdgeFunctionDetail>(`/v1/projects/${ref}/functions/${functionSlug}`);
}

async function fetchSecrets(
  ctx: ToolContext<SupabaseProvider>,
  params: EdgeDeployReadinessParams,
): Promise<SecretItem[]> {
  return ctx.provider.supabase.get<SecretItem[]>(`/v1/projects/${params.ref}/secrets`);
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeReadinessList(functions: EdgeFunctionItem[]): FunctionReadiness[] {
  return [...functions]
    .map((fn) => ({
      slug: fn.slug,
      name: fn.name,
      status: fn.status,
      status_ok: fn.status === "ACTIVE",
      version: fn.version,
      version_ok: fn.version > 0,
      verify_jwt: fn.verify_jwt,
      ready: fn.status === "ACTIVE" && fn.version > 0,
      created_at: fn.created_at,
    }))
    .sort((a, b) => {
      if (a.ready !== b.ready) return a.ready ? 1 : -1;
      return a.slug.localeCompare(b.slug);
    });
}

function computeDeployVerdict(
  params: EdgeDeployReadinessParams,
  readinessList: FunctionReadiness[],
  secretNames: string[],
): DeployVerdict {
  const readyCount = readinessList.filter((fn) => fn.ready).length;
  const notReadyCount = readinessList.filter((fn) => !fn.ready).length;
  const verdict =
    readinessList.length === 0
      ? "NO_FUNCTIONS"
      : readinessList.every((fn) => fn.ready)
        ? "READY"
        : "NOT_READY";
  return {
    mode: params.function_slug ? "single" : "project_wide",
    total_functions: readinessList.length,
    ready_count: readyCount,
    not_ready_count: notReadyCount,
    all_ready: readinessList.length > 0 && readinessList.every((fn) => fn.ready),
    secret_count: secretNames.length,
    verdict,
  };
}

function buildHints(
  params: EdgeDeployReadinessParams,
  verdict: DeployVerdict,
  degraded: string[],
): string[] {
  const hints: string[] = [
    "EdgeFunction status values: ACTIVE=deployed and serving traffic, PENDING_DEPLOYMENT=deployment in progress, REMOVING=deletion in progress, FAILED=last deployment failed",
    "JWT verification (verify_jwt: true) must be enabled for production edge functions that handle authenticated requests",
    "Secrets are injected as environment variables at Edge Function invocation time — secret names are visible but values are not returned by the API",
    `Edge function slugs are used as URL path components: https://${params.ref}.functions.supabase.co/{slug}`,
  ];
  if (verdict.not_ready_count > 0) {
    hints.push(`${verdict.not_ready_count} function(s) not in ACTIVE state — resolve deployment issues before proceeding`);
  }
  if (verdict.secret_count === 0) {
    hints.push(`No secrets configured for project ${params.ref} — verify edge functions do not require environment variables`);
  }
  if (verdict.total_functions === 0) {
    hints.push(`No edge functions found in project ${params.ref} — nothing to validate`);
  }
  if (verdict.verdict === "READY") {
    hints.push(`All ${verdict.total_functions} function(s) are ACTIVE with ${verdict.secret_count} secret(s) available — project is deploy-ready`);
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const edgeDeployReadinessHandler= async (rawParams: Record<string, unknown>, ctx: ToolContext<SupabaseProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as EdgeDeployReadinessParams;

  // Step 1: Fetch — c1 + c3 always; c2 only in mode 1
  const [r1, r2, r3] = await Promise.allSettled([
    fetchFunctions(ctx, params),
    params.function_slug
      ? fetchFunction(ctx, params.ref, params.function_slug)
      : Promise.resolve(null),
    fetchSecrets(ctx, params),
  ]);

  // c1 is CRITICAL
  if (r1.status === "rejected") throw r1.reason as unknown as Error;
  // c2 is CRITICAL (mode 1 only)
  if (params.function_slug && r2.status === "rejected") throw r2.reason as unknown as Error;

  const allFunctions = r1.status === "fulfilled" ? r1.value : [];
  const functionDetail = r2.status === "fulfilled" ? r2.value : null;
  const secretItems = r3.status === "fulfilled" ? (r3.value ?? []) : [];
  const degraded: string[] = [];
  if (r3.status === "rejected") degraded.push("Secret");

  // Step 2: Transform
  // t2: target_functions — mode 1 uses c2 detail; mode 2 uses all
  let targetFunctions: EdgeFunctionItem[];
  if (params.function_slug && functionDetail) {
    targetFunctions = [functionDetail];
  } else if (params.function_slug) {
    targetFunctions = allFunctions.filter((f) => f.slug === params.function_slug);
  } else {
    targetFunctions = allFunctions;
  }

  // t3: secret names
  const secretNames = secretItems.map((s) => s.name);
  // t4: readiness per function
  const functionReadinessList = computeReadinessList(targetFunctions);
  // t5: aggregate verdict
  const deployVerdict = computeDeployVerdict(params, functionReadinessList, secretNames);

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = functionReadinessList.length;
  const shown = functionReadinessList.slice(0, maxResults);

  const contextLine = `Project ${params.ref} edge deploy readiness: ${deployVerdict.verdict} (${deployVerdict.ready_count}/${deployVerdict.total_functions} functions ready, ${deployVerdict.secret_count} secrets configured)`;
  const verdictKV = [
    `Mode: ${deployVerdict.mode}`,
    `Verdict: ${deployVerdict.verdict}`,
    `Ready: ${deployVerdict.ready_count}/${deployVerdict.total_functions}`,
    `All Ready: ${String(deployVerdict.all_ready)}`,
    `Secrets Configured: ${deployVerdict.secret_count}`,
  ].join("\n");

  const headers = ["Function", "Status", "Version", "JWT Verification", "Ready"];
  const rows: Record<string, string>[] = shown.map((fn) => ({
    "Function": fn.slug,
    "Status": fn.status,
    "Version": String(fn.version),
    "JWT Verification": fn.verify_jwt ? "yes" : "no",
    "Ready": fn.ready ? "yes" : "no",
  }));

  const secretKV = [
    `Count: ${secretNames.length}`,
    secretNames.length > 0 ? `Names: ${secretNames.join(", ")}` : "No secrets configured",
  ].join("\n");

  const content = [
    contextLine,
    `## Deploy Verdict\n${verdictKV}`,
    `## Function Readiness\n${formatCSV(headers, rows)}`,
    `## Secret Inventory\n${secretKV}`,
  ].join("\n\n");

  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shown.length, 0);

  // Step 4: Hints
  const hints = buildHints(params, deployVerdict, degraded);

  return { content: trimmed, hints, pagination };
};

void EdgeDeployReadinessInput;
