import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient } from "../../adapter/client";
import type {
  PlatformIncidentTriageParams,
  WorkerScript,
  QueueHealth,
  WorkflowHealth,
  PrimitiveHealth,
  WorkflowInstance,
  DeploymentItem,
  EnrichedWorker,
  IncidentAssessment,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError, sanitizeForError } from "../../adapter/cloudflare-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchWorkers(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<WorkerScript[]> {
  const resp = await ctx.provider.get<WorkerScript[]>(`/accounts/${accountId}/workers/scripts`, {});
  return resp.result ?? [];
}

async function fetchQueue(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  primitiveId: string,
): Promise<unknown> {
  const resp = await ctx.provider.get<unknown>(
    `/accounts/${accountId}/queues/${primitiveId}`,
    {},
  );
  return resp.result;
}

async function fetchD1Database(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  primitiveId: string,
): Promise<unknown> {
  const resp = await ctx.provider.get<unknown>(
    `/accounts/${accountId}/d1/database/${primitiveId}`,
    {},
  );
  return resp.result;
}

async function fetchWorkflow(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  primitiveId: string,
): Promise<unknown> {
  const resp = await ctx.provider.get<unknown>(
    `/accounts/${accountId}/workflows/${primitiveId}`,
    {},
  );
  return resp.result;
}

async function fetchPrimitive(
  ctx: ToolContext<CloudflareClient>,
  params: PlatformIncidentTriageParams,
): Promise<unknown> {
  if (params.primitive_type === "queue") return fetchQueue(ctx, params.account_id, params.primitive_identifier);
  if (params.primitive_type === "d1") return fetchD1Database(ctx, params.account_id, params.primitive_identifier);
  if (params.primitive_type === "workflow") return fetchWorkflow(ctx, params.account_id, params.primitive_identifier);
  throw new Error(`Unsupported primitive_type: ${sanitizeForError(params.primitive_type)}`);
}

async function fetchWorkflowInstances(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  primitiveId: string,
): Promise<{ instances: WorkflowInstance[]; totalCount: number }> {
  const resp = await ctx.provider.get<WorkflowInstance[]>(
    `/accounts/${accountId}/workflows/${primitiveId}/instances`,
    { status: "errored" },
  );
  return {
    instances: resp.result ?? [],
    totalCount: resp.result_info?.total_count ?? 0,
  };
}

async function fetchDeployments(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  scriptName: string,
): Promise<DeploymentItem[]> {
  const resp = await ctx.provider.get<{ deployments: DeploymentItem[] }>(
    `/accounts/${accountId}/workers/scripts/${scriptName}/deployments`,
    {},
  );
  return resp.result?.deployments ?? [];
}

// ─── Transform helpers ───────────────────────────────────────────

function computeBlastRadius(
  workers: WorkerScript[],
  primitiveHealth: PrimitiveHealth,
  primitiveType: string,
): WorkerScript[] {
  if (primitiveType === "queue") {
    const qh = primitiveHealth as QueueHealth;
    const linked = new Set<string>([
      ...qh.producers.map((p) => p.script),
      ...qh.consumers.map((c) => c.script),
    ]);
    return workers.filter((w) => linked.has(w.id) || linked.has(w.script_name ?? w.id));
  }
  if (primitiveType === "workflow") {
    const wh = primitiveHealth as WorkflowHealth;
    return workers.filter((w) => (w.script_name ?? w.id) === wh.script_name);
  }
  // d1: binding names are not deterministic via API — include all workers (approximate)
  return [...workers];
}

function computeIncidentAssessment(
  primitiveHealth: PrimitiveHealth,
  primitiveType: string,
  primitiveId: string,
  affectedCount: number,
): IncidentAssessment {
  const noConsumers =
    primitiveType === "queue" && (primitiveHealth as QueueHealth).consumers_total_count === 0;
  const isCritical = noConsumers || affectedCount > 5;
  const severity: "CRITICAL" | "DEGRADED" | "NOMINAL" = isCritical
    ? "CRITICAL"
    : affectedCount > 0
      ? "DEGRADED"
      : "NOMINAL";
  const isolation: "PLATFORM_WIDE" | "ISOLATED" = affectedCount > 5 ? "PLATFORM_WIDE" : "ISOLATED";
  return { severity, isolation, affectedCount, primitiveType, primitiveId };
}

function enrichWithDeployments(
  affectedWorkers: WorkerScript[],
  deployments: DeploymentItem[],
  targetScript: string,
): EnrichedWorker[] {
  const sorted = [...deployments].sort(
    (a, b) => new Date(b.created_on).getTime() - new Date(a.created_on).getTime(),
  );
  return affectedWorkers.map((w) => {
    const name = w.script_name ?? w.id;
    const lastDeployment = name === targetScript ? (sorted[0] ?? null) : null;
    return { script_name: name, lastDeployment };
  });
}

function computeRecommendation(
  params: PlatformIncidentTriageParams,
  primitiveHealth: PrimitiveHealth,
  enrichedWorkers: EnrichedWorker[],
  erroredTotal: number,
): string {
  const qh = primitiveHealth as QueueHealth;
  if (params.primitive_type === "queue" && qh.consumers_total_count === 0) {
    return "PAUSE_PRODUCERS: No active consumers detected — stop message producers to prevent further DLQ overflow";
  }
  const first = enrichedWorkers[0];
  const deployAge =
    first?.lastDeployment != null
      ? Date.now() - new Date(first.lastDeployment.created_on).getTime()
      : Infinity;
  if (deployAge < 7_200_000) {
    return `ROLLBACK: Recent deployment detected at ${first!.lastDeployment!.created_on} — rollback to the previous version via the Workers dashboard`;
  }
  if (params.primitive_type === "workflow" && erroredTotal > 0) {
    return `REVIEW_FAILING_STEPS: ${erroredTotal} errored instances found — inspect step-level errors in the Cloudflare dashboard`;
  }
  if (params.primitive_type === "queue" && params.symptom === "dlq_overflow") {
    return "INVESTIGATE_CONSUMERS: Review consumer error rate and retry configuration";
  }
  if (params.primitive_type === "d1") {
    return "CHECK_QUERY_PATTERNS: D1 schema health is nominal via API — verify application-level query patterns and index coverage with the developer team";
  }
  return "ESCALATE: No clear root cause identified — escalate to Cloudflare support with account_id, primitive_type, primitive_identifier, and incident timeline";
}

// ─── Output helpers ──────────────────────────────────────────────

function formatPrimitiveHealthKV(health: PrimitiveHealth): string {
  const raw = health as unknown as Record<string, unknown>;
  return Object.entries(raw)
    .map(([k, v]) => {
      const display = typeof v === "object" && v !== null ? JSON.stringify(v) : String(v ?? "");
      return `${k}: ${display}`;
    })
    .join("\n");
}

function formatIncidentAssessmentKV(a: IncidentAssessment): string {
  return [
    `severity: ${a.severity}`,
    `isolation: ${a.isolation}`,
    `affected_workers_count: ${a.affectedCount}`,
    `primitive_type: ${a.primitiveType}`,
    `primitive_id: ${a.primitiveId}`,
  ].join("\n");
}

function buildOutputContent(
  params: PlatformIncidentTriageParams,
  primitiveHealth: PrimitiveHealth,
  assessment: IncidentAssessment,
  rows: Record<string, string>[],
  recommendation: string,
): { content: string; total: number; shownCount: number } {
  const maxResults = getMaxResults("concise");
  const total = rows.length;
  const shown = rows.slice(0, maxResults);
  const tableContent =
    shown.length > 0
      ? formatCSV(
          ["Worker", "Last Deployed", "Deployment ID"],
          shown,
        )
      : "(no dependent Workers found)";
  const contextLine = `Incident triage for ${params.primitive_type} '${params.primitive_identifier}' — ${assessment.affectedCount} Workers in blast radius, severity: ${assessment.severity}`;
  const content = [
    contextLine,
    "",
    "## Primitive Health Status",
    formatPrimitiveHealthKV(primitiveHealth),
    "",
    "## Incident Assessment",
    formatIncidentAssessmentKV(assessment),
    "",
    "## Blast Radius: Affected Workers",
    tableContent,
    "",
    "## Recommended Mitigation",
    `- ${recommendation}`,
  ].join("\n");
  return { content, total, shownCount: shown.length };
}

function buildHints(
  params: PlatformIncidentTriageParams,
  assessment: IncidentAssessment,
  enrichedWorkers: EnrichedWorker[],
  erroredTotal: number,
  degraded: string[],
): string[] {
  const hints: string[] = [
    "Queue health via API shows producer/consumer configuration only — DLQ message count and individual failure reasons require the Cloudflare dashboard or a Logpush job",
    "D1 API returns schema metadata (num_tables, file_size) but not runtime query latency — latency spike incidents require application-level telemetry outside this tool's scope",
    "Workflow errored instance count is available via the instances API; step-level input/output payloads and execution traces are not accessible through the Workflows API",
    "Worker deployment correlation uses deployments created via the Workers API — deployments made via Pages, Wrangler CLI, or external CI not tracked here may be absent",
  ];
  if (assessment.affectedCount > 5) {
    hints.push(
      `${assessment.affectedCount} Workers in blast radius — this appears to be a platform-wide incident; coordinate with all dependent service owners before taking mitigation action`,
    );
  }
  if (assessment.affectedCount === 0) {
    hints.push(
      "No dependent Workers found for this primitive — the incident may be externally triggered, configuration-only, or the primitive_identifier does not match any Worker binding",
    );
  }
  if (assessment.severity === "CRITICAL") {
    hints.push(
      "Severity is CRITICAL — escalate to the on-call lead and open a Cloudflare support ticket immediately with account_id and primitive details",
    );
  }
  if (params.primitive_type === "workflow" && erroredTotal > 0) {
    hints.push(
      `${erroredTotal} errored Workflow instances detected — step-level trace inspection is required in the Cloudflare dashboard for full root cause determination`,
    );
  }
  const first = enrichedWorkers[0];
  if (first?.lastDeployment != null) {
    const age = Date.now() - new Date(first.lastDeployment.created_on).getTime();
    if (age < 7_200_000) {
      hints.push(
        "Recent deployment detected within the last 2 hours — rollback to the previous version is the highest-confidence mitigation action",
      );
    }
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const platformIncidentTriageHandler = async (
  rawParams: PlatformIncidentTriageParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as PlatformIncidentTriageParams;

  // Phase 1: Critical parallel fetches (c1 + c2|c3|c4)
  const [workersResult, primitiveResult] = await Promise.allSettled([
    fetchWorkers(ctx, params.account_id),
    fetchPrimitive(ctx, params),
  ]);

  const allWorkers = workersResult.status === "fulfilled" ? workersResult.value : null;
  if (!allWorkers || allWorkers.length === 0) throw noDataError("Workers", params.account_id);

  const primitiveData = primitiveResult.status === "fulfilled" ? primitiveResult.value : null;
  if (!primitiveData) throw noDataError(params.primitive_type, params.primitive_identifier);

  // t1: Determine primaryWorker for deployment correlation
  const primaryWorker = params.worker_name ?? allWorkers[0]?.id ?? "";

  // t2: Build primitiveHealth with type annotation
  const primitiveHealth = {
    ...(primitiveData as object),
    type: params.primitive_type,
  } as unknown as PrimitiveHealth;

  // Phase 2: Enrichment parallel fetches (c5 + c6)
  const c5Promise =
    params.primitive_type === "workflow"
      ? fetchWorkflowInstances(ctx, params.account_id, params.primitive_identifier)
      : Promise.resolve({
          instances: [] as WorkflowInstance[],
          totalCount: 0,
        });
  const c6Promise =
    primaryWorker !== ""
      ? fetchDeployments(ctx, params.account_id, primaryWorker)
      : Promise.resolve([] as DeploymentItem[]);

  const [instancesResult, deploymentsResult] = await Promise.allSettled([c5Promise, c6Promise]);

  const degraded: string[] = [];
  const instancesData =
    instancesResult.status === "fulfilled"
      ? instancesResult.value
      : { instances: [] as WorkflowInstance[], totalCount: 0 };
  if (instancesResult.status === "rejected") degraded.push("WorkflowInstances");

  const deployments =
    deploymentsResult.status === "fulfilled"
      ? deploymentsResult.value
      : [] as DeploymentItem[];
  if (deploymentsResult.status === "rejected") degraded.push("WorkerDeployments");

  // t3: Filter blast radius
  const affectedWorkers = computeBlastRadius(allWorkers, primitiveHealth, params.primitive_type);
  const affectedCount = affectedWorkers.length;

  // t4: Compute incident assessment
  const assessment = computeIncidentAssessment(
    primitiveHealth,
    params.primitive_type,
    params.primitive_identifier,
    affectedCount,
  );

  // t5: Enrich workers with deployment data
  const enrichedWorkers = enrichWithDeployments(affectedWorkers, deployments, primaryWorker);

  // t6: Compute mitigation recommendation
  const erroredTotal = instancesData.totalCount;
  const recommendation = computeRecommendation(params, primitiveHealth, enrichedWorkers, erroredTotal);

  // t7: Format output sections
  const rows: Record<string, string>[] = enrichedWorkers.map((w) => ({
    "Worker": w.script_name,
    "Last Deployed": w.lastDeployment?.created_on ?? "unknown",
    "Deployment ID": w.lastDeployment?.id ?? "N/A",
  }));

  const { content: raw, total, shownCount } = buildOutputContent(
    params, primitiveHealth, assessment, rows, recommendation,
  );

  const budget = getTokenBudget("concise", ctx.env);
  const { content: trimmed, pagination } = enforceTokenBudget(raw, budget, total, shownCount, 0);

  const hints = buildHints(params, assessment, enrichedWorkers, erroredTotal, degraded);

  return { content: trimmed, hints, pagination };
};
