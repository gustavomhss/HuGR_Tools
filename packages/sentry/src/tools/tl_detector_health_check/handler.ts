// ─── Imports ──────────────────────────────────────────────────────────────────

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { DetectorHealthCheckInput } from "./schema.js";
import type {
  DetectorHealthCheckParams,
  DetectorRecord,
  DetectorListRecord,
  ProjectRecord,
  FiringScope,
  EnrichedDetector,
  DetectorsByProject,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/sentry-output.js";
import { noDataError, validateRequiredString } from "../../adapter/sentry-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────────────────

async function fetchDetector(
  ctx: ToolContext<SentryClient>,
  params: { organization_slug: string; detector_id: string },
): Promise<DetectorRecord> {
  return ctx.provider.get<DetectorRecord>(
    `/organizations/${params.organization_slug}/detectors/${params.detector_id}/`,
  );
}

async function fetchDetectorList(
  ctx: ToolContext<SentryClient>,
  params: { organization_slug: string; environment?: string },
): Promise<{ data: DetectorListRecord[] }> {
  const queryParams: Record<string, string> = {};
  if (params.environment) queryParams["environment"] = params.environment;
  return ctx.provider.get<{ data: DetectorListRecord[] }>(
    `/organizations/${params.organization_slug}/detectors/`,
    queryParams,
  );
}

async function fetchProject(
  ctx: ToolContext<SentryClient>,
  params: { organization_slug: string; projectId: string },
): Promise<ProjectRecord> {
  return ctx.provider.get<ProjectRecord>(
    `/projects/${params.organization_slug}/${params.projectId}/`,
  );
}

// ─── Compute / Derive helpers ─────────────────────────────────────────────────

function computeFiringScope(
  target: DetectorRecord,
  activeDetectors: DetectorListRecord[],
): FiringScope {
  const projectIds = new Set(activeDetectors.map((d) => d.projectId));
  const distinctProjectCount = projectIds.size;
  const activeDetectorCount = activeDetectors.length;
  const scope: "SYSTEMIC" | "ISOLATED" =
    activeDetectorCount > 3 || distinctProjectCount > 1 ? "SYSTEMIC" : "ISOLATED";
  const verdict: "likely_false_positive" | "likely_regression" =
    scope === "ISOLATED" ? "likely_false_positive" : "likely_regression";
  return { scope, verdict, activeDetectorCount, distinctProjectCount, targetDetectorStatus: target.status };
}

function deriveEnrichedDetector(
  target: DetectorRecord,
  project: ProjectRecord | null,
): EnrichedDetector {
  return {
    id: target.id,
    name: target.name,
    type: target.type,
    status: target.status,
    projectId: target.projectId,
    dateCreated: target.dateCreated,
    projectName: project ? project.name : null,
    projectSlug: project ? project.slug : target.projectId,
    projectPlatform: project ? project.platform : null,
  };
}

function computeDetectorsByProject(
  activeDetectors: DetectorListRecord[],
): DetectorsByProject[] {
  const map = new Map<string, { names: string[] }>();
  for (const d of activeDetectors) {
    const entry = map.get(d.projectId);
    if (entry) {
      entry.names.push(d.name);
    } else {
      map.set(d.projectId, { names: [d.name] });
    }
  }
  return Array.from(map.entries())
    .map(([projectId, { names }]) => ({ projectId, detectorCount: names.length, detectorNames: names }))
    .sort((a, b) => b.detectorCount - a.detectorCount);
}

function formatKVSection(title: string, pairs: Record<string, string>): string {
  const lines = Object.entries(pairs).map(([k, v]) => `${k}: ${v}`).join("\n");
  return `## ${title}\n${lines}`;
}

// ─── Handler ──────────────────────────────────────────────────────────────────

export const detectorHealthCheckHandler = async (
  rawParams: DetectorHealthCheckParams,
  ctx: ToolContext<SentryClient>,
): Promise<ToolResult & { pagination?: unknown }> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "organization_slug");
  validateRequiredString(p, "detector_id");
  const params = rawParams as unknown as DetectorHealthCheckParams;

  // ── Step 1: Fetch c1 and c2 in parallel (no dependencies) ────────────────
  const [r1, r2] = await Promise.allSettled([
    fetchDetector(ctx, params),
    fetchDetectorList(ctx, params),
  ]);

  if (r1.status === "rejected") {
    throw noDataError("Detector", `detector_id: ${params.detector_id}`);
  }
  const targetDetector = r1.value;

  const listResponse = r2.status === "fulfilled" ? r2.value : { data: [] };
  const degraded: string[] = [];
  if (r2.status === "rejected") degraded.push("Detector list");

  // ── Step 1b: Fetch c3 — depends on c1 (needs projectId) ──────────────────
  let projectData: ProjectRecord | null = null;
  try {
    projectData = await fetchProject(ctx, {
      organization_slug: params.organization_slug,
      projectId: targetDetector.projectId,
    });
  } catch {
    // ENRICHMENT — degrade gracefully on 404/403/500
  }

  // ── Step 2: Transform ─────────────────────────────────────────────────────
  const rawData: DetectorListRecord[] = listResponse.data ?? [];
  const activeDetectors = rawData.filter((d) => d.status !== "disabled");
  const firingScope = computeFiringScope(targetDetector, activeDetectors);
  const enrichedDetector = deriveEnrichedDetector(targetDetector, projectData);
  const detectorsByProject = computeDetectorsByProject(activeDetectors);

  // ── Step 3: Format output ─────────────────────────────────────────────────
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = detectorsByProject.length;
  const shown = detectorsByProject.slice(0, maxResults);

  const contextLine =
    `Detector ${params.detector_id} in ${params.organization_slug} — ` +
    `${firingScope.scope} scope, ${firingScope.activeDetectorCount} active detector(s) ` +
    `across ${firingScope.distinctProjectCount} project(s)`;

  const profileSection = formatKVSection("Detector Profile", {
    "Name": enrichedDetector.name,
    "Type": enrichedDetector.type,
    "Status": enrichedDetector.status,
    "Project": enrichedDetector.projectName ?? enrichedDetector.projectSlug,
    "Platform": enrichedDetector.projectPlatform ?? "unknown",
    "Created": enrichedDetector.dateCreated,
  });

  const assessmentSection = formatKVSection("Health Assessment", {
    "Scope": firingScope.scope,
    "Verdict": firingScope.verdict,
    "Active Detectors": String(firingScope.activeDetectorCount),
    "Distinct Projects": String(firingScope.distinctProjectCount),
  });

  const headers = ["Project ID", "Active Detectors", "Detector Names"];
  const rows: Record<string, string>[] = shown.map((g) => ({
    "Project ID": g.projectId,
    "Active Detectors": String(g.detectorCount),
    "Detector Names": g.detectorNames.join(", "),
  }));
  const tableSection = `## Active Detectors by Project\n${formatCSV(headers, rows)}`;

  const content = `${contextLine}\n\n${profileSection}\n\n${assessmentSection}\n\n${tableSection}`;

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, total, shown.length, 0,
  );

  // ── Step 4: Hints ─────────────────────────────────────────────────────────
  const hints: string[] = [
    "Detector status values: active, disabled, muted",
    "ISOLATED scope means only this detector or project is affected; SYSTEMIC scope means multiple projects or detectors are simultaneously active",
    "A muted detector can still fire internally; verify that muting was intentional before dismissing the alert",
  ];

  if (firingScope.activeDetectorCount > 5) {
    hints.push(
      `${firingScope.activeDetectorCount} detectors currently active across the organization — ` +
      `systemic scope detected, investigate a recent deployment or infrastructure event`,
    );
  }
  if (firingScope.scope === "ISOLATED" && firingScope.targetDetectorStatus === "active") {
    hints.push(
      "Only this detector is firing in isolation — review detector thresholds and recent project-level changes for a potential false positive",
    );
  }
  if (firingScope.targetDetectorStatus === "muted") {
    hints.push(
      "Detector is currently muted — confirm suppression is intentional and evaluate whether muting should be lifted",
    );
  }
  if (firingScope.distinctProjectCount > 1) {
    hints.push(
      `${firingScope.distinctProjectCount} projects have active detectors — ` +
      `cross-project scope indicates a real regression or platform-wide event`,
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};

void DetectorHealthCheckInput;
