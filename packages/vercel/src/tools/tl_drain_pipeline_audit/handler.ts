import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { DrainPipelineAuditInput } from "./schema.js";
import type {
  DrainPipelineAuditParams,
  LogDrainItem,
  GenericDrainItem,
  LogDrainDetail,
  NormalizedDrain,
  AnnotatedDrain,
} from "./types.js";
import {
  formatCSV,
  enforceTokenBudget,
  getTokenBudget,
  getMaxResults,
} from "../../adapter/vercel-output.js";
import { noDataError, validateRequiredString } from "../../adapter/vercel-errors.js";

// ─── Extraction helpers ───────────────────────────────────────────

function extractArray<T>(resp: unknown): T[] {
  if (Array.isArray(resp)) return resp as T[];
  if (resp != null && typeof resp === "object" && "drains" in resp) {
    const arr = (resp as Record<string, unknown>)["drains"];
    return Array.isArray(arr) ? (arr as T[]) : [];
  }
  return [];
}

function normalizeLogDrain(item: LogDrainItem): NormalizedDrain {
  return {
    id: item.id,
    url: item.url,
    sources: item.sources ?? [],
    status: item.status ?? "unknown",
    teamId: item.teamId,
    createdAt: item.createdAt,
    name: item.name ?? item.url,
    projectIds: item.projectIds ?? [],
    drainKind: "log-drain",
  };
}

function normalizeGenericDrain(item: GenericDrainItem): NormalizedDrain {
  return {
    id: item.id,
    url: item.url,
    sources: [],
    status: item.status ?? "unknown",
    teamId: item.teamId,
    createdAt: item.createdAt,
    name: item.url,
    projectIds: [],
    drainKind: "generic-drain",
    type: item.type ?? "unknown",
  };
}

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchLogDrains(
  ctx: ToolContext<VercelClient>,
  params: { team_id: string; limit?: number },
): Promise<unknown> {
  const qp: Record<string, string> = { teamId: params.team_id };
  if (params.limit != null) qp["limit"] = String(params.limit);
  return ctx.provider.get<unknown>("/v1/log-drains", qp);
}

async function fetchGenericDrains(
  ctx: ToolContext<VercelClient>,
  params: { team_id: string },
): Promise<unknown> {
  return ctx.provider.get<unknown>("/v1/drains", { teamId: params.team_id });
}

async function fetchLogDrainDetail(
  ctx: ToolContext<VercelClient>,
  id: string,
  teamId: string,
): Promise<LogDrainDetail> {
  return ctx.provider.get<LogDrainDetail>(`/v1/log-drains/${id}`, { teamId });
}

// ─── Enrichment (t3 fan-out) ──────────────────────────────────────

async function enrichLogDrains(
  ctx: ToolContext<VercelClient>,
  drains: NormalizedDrain[],
  teamId: string,
): Promise<NormalizedDrain[]> {
  if (drains.length === 0) return [];
  const results = await Promise.allSettled(
    drains.map((d) => fetchLogDrainDetail(ctx, d.id, teamId)),
  );
  const detailMap = new Map<string, LogDrainDetail>();
  results.forEach((r, i) => {
    if (r.status === "fulfilled" && r.value != null) {
      detailMap.set(drains[i]!.id, r.value);
    }
  });
  return drains.map((d) => {
    const detail = detailMap.get(d.id);
    if (!detail) return d;
    return {
      ...d,
      secret: detail.secret ? "***" : null,
      headers:
        Object.keys(detail.headers ?? {}).length > 0 ? "[present]" : null,
    };
  });
}

// ─── Compute / derive helpers ─────────────────────────────────────

function computeStaleness(
  drain: NormalizedDrain,
  threshold: number,
): AnnotatedDrain {
  const daysOld = Math.floor(
    (Date.now() - drain.createdAt) / (1000 * 60 * 60 * 24),
  );
  return { ...drain, daysOld, isStale: daysOld > threshold };
}

function buildOutputContent(
  shownDrains: AnnotatedDrain[],
  staleCandidates: AnnotatedDrain[],
  contextLine: string,
): string {
  const headers1 = ["ID", "Kind", "URL", "Status", "Created", "Days Old", "Stale?"];
  const rows1: Record<string, string>[] = shownDrains.map((d) => ({
    "ID": d.id,
    "Kind": d.drainKind,
    "URL": d.url,
    "Status": d.status,
    "Created": new Date(d.createdAt).toISOString().slice(0, 10),
    "Days Old": String(d.daysOld),
    "Stale?": d.isStale ? "YES" : "no",
  }));
  const section1 = `## Unified Drain Inventory\n${formatCSV(headers1, rows1)}`;

  const headers2 = ["ID", "Kind", "URL", "Days Old", "Recommended Action"];
  const rows2: Record<string, string>[] = staleCandidates.map((d) => ({
    "ID": d.id,
    "Kind": d.drainKind,
    "URL": d.url,
    "Days Old": String(d.daysOld),
    "Recommended Action": "Review and delete if unused",
  }));
  const section2 =
    staleCandidates.length > 0
      ? `\n\n## Stale Drain Candidates\n${formatCSV(headers2, rows2)}`
      : "";

  return `${contextLine}\n\n${section1}${section2}`;
}

function buildHints(
  logDrainCount: number,
  genericDrainCount: number,
  totalCount: number,
  staleCandidateCount: number,
  staleThreshold: number,
  teamId: string,
  degraded: string[],
): string[] {
  const hints: string[] = [
    "LogDrains stream build, runtime, and static logs to external endpoints. Generic Drains handle telemetry and event data to observability platforms.",
    "A drain is flagged as stale if its createdAt age exceeds stale_days_threshold. Verify actual usage in your observability platform before deleting.",
    "Drain status values: 'ready' = active and receiving traffic, 'disabled' = inactive. Disabled drains are prime stale removal candidates.",
  ];
  if (staleCandidateCount > 0) {
    hints.push(
      `${staleCandidateCount} drain(s) are older than ${staleThreshold} days and are candidates for removal.`,
    );
  }
  if (genericDrainCount === 0 && logDrainCount > 0) {
    hints.push(
      "No generic telemetry Drains found. Only LogDrain configurations are present for this team.",
    );
  }
  if (logDrainCount === 0 && genericDrainCount > 0) {
    hints.push(
      "No LogDrains found. Only generic Drain configurations are present for this team.",
    );
  }
  if (totalCount === 0) {
    hints.push(
      `No drain configurations found for team ${teamId}. Verify the teamId is correct and the account has drain configurations.`,
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ──────────────────────────────────────────────────────

export const drainPipelineAuditHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<VercelClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as DrainPipelineAuditParams;
  validateRequiredString(params.team_id, "team_id");
  const staleThreshold = params.stale_days_threshold ?? 90;

  // Step 1: Fetch c1 and c2 in parallel (Tier B)
  const [r1, r2] = await Promise.allSettled([
    fetchLogDrains(ctx, params),
    fetchGenericDrains(ctx, params),
  ]);
  const degraded: string[] = [];
  if (r1.status === "rejected") degraded.push("LogDrain");
  if (r2.status === "rejected") degraded.push("Drain");

  // t1, t2: Extract and normalize
  const logDrains: NormalizedDrain[] = extractArray<LogDrainItem>(
    r1.status === "fulfilled" ? r1.value : null,
  ).map(normalizeLogDrain);
  const genericDrains: NormalizedDrain[] = extractArray<GenericDrainItem>(
    r2.status === "fulfilled" ? r2.value : null,
  ).map(normalizeGenericDrain);

  if (degraded.length >= 2) {
    throw noDataError("Drain", `team ${params.team_id}`);
  }

  // t3: Enrich log drains via fan-out c3
  const enrichedLogDrains = await enrichLogDrains(
    ctx,
    logDrains,
    params.team_id,
  );

  // t4-t6: Merge, compute staleness, sort by createdAt ASC
  const sortedDrains = [...enrichedLogDrains, ...genericDrains]
    .map((d) => computeStaleness(d, staleThreshold))
    .sort((a, b) => a.createdAt - b.createdAt);

  // t7: Filter stale candidates
  const staleCandidates = sortedDrains.filter((d) => d.isStale);

  const totalCount = sortedDrains.length;
  const logDrainCount = logDrains.length;
  const genericDrainCount = genericDrains.length;
  const staleCandidateCount = staleCandidates.length;

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const shown = sortedDrains.slice(0, maxResults);

  const contextLine = `Showing ${totalCount} drains (${logDrainCount} log drains, ${genericDrainCount} generic drains) for team ${params.team_id} — ${staleCandidateCount} stale candidates (>${staleThreshold} days old)`;
  const content = buildOutputContent(shown, staleCandidates, contextLine);
  const { content: trimmed, pagination } = enforceTokenBudget(
    content,
    budget,
    totalCount,
    shown.length,
    0,
  );

  // Step 4: Hints
  const hints = buildHints(
    logDrainCount,
    genericDrainCount,
    totalCount,
    staleCandidateCount,
    staleThreshold,
    params.team_id,
    degraded,
  );

  return { content: trimmed, hints, pagination };
};

void DrainPipelineAuditInput;
