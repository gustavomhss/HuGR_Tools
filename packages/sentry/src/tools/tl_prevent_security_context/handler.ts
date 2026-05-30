import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { PreventSecurityContextInput } from "./schema.js";
import type { PreventSecurityContextParams } from "./types.js";
import type {
  IntegrationItem,
  FindingResponse,
  RepoListItem,
  RepoResponse,
  FindingItem,
  FindingContext,
  RepoProfile,
  FindingsSummary,
  RiskAssessment,
  VcsHealthResult,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/sentry-output.js";
import { noDataError, validateRequiredString } from "../../adapter/sentry-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchIntegrations(ctx: ToolContext<SentryClient>, params: PreventSecurityContextParams): Promise<IntegrationItem[]> {
  const query: Record<string, string> = { provider_key: params.provider ?? "github" };
  return ctx.provider.get<IntegrationItem[]>(
    `/organizations/${params.organization_slug}/integrations/`,
    query,
  );
}

async function fetchFinding(ctx: ToolContext<SentryClient>, params: PreventSecurityContextParams): Promise<FindingResponse> {
  return ctx.provider.get<FindingResponse>(
    `/organizations/${params.organization_slug}/prevent/findings/${params.finding_id}/`,
  );
}

async function fetchRepositories(ctx: ToolContext<SentryClient>, params: PreventSecurityContextParams): Promise<RepoListItem[]> {
  return ctx.provider.get<RepoListItem[]>(
    `/organizations/${params.organization_slug}/prevent/owner/${params.owner}/repositories/`,
  );
}

async function fetchRepository(
  ctx: ToolContext<SentryClient>,
  org: string,
  owner: string,
  repo: string,
): Promise<RepoResponse> {
  return ctx.provider.get<RepoResponse>(
    `/organizations/${org}/prevent/owner/${owner}/repository/${repo}/`,
  );
}

async function fetchRepositoryFindings(
  ctx: ToolContext<SentryClient>,
  org: string,
  owner: string,
  repo: string,
): Promise<FindingItem[]> {
  return ctx.provider.get<FindingItem[]>(
    `/organizations/${org}/prevent/owner/${owner}/repository/${repo}/findings/`,
  );
}

// ─── Transform helpers ────────────────────────────────────────────

function filterIntegrations(integrations: IntegrationItem[], provider: string): VcsHealthResult {
  const vcsIntegrations = integrations.filter(
    (i) => i.provider.key.toLowerCase() === provider.toLowerCase(),
  );
  const vcsHealthOk = vcsIntegrations.length > 0 && vcsIntegrations.some((i) => i.status === "active");
  return { vcsIntegrations, vcsHealthOk };
}

function extractFindingContext(finding: FindingResponse | null): FindingContext | null {
  if (!finding) return null;
  return {
    findingId: finding.id,
    secretType: finding.type,
    severity: finding.severity,
    status: finding.status,
    owner: finding.owner,
    repository: finding.repository,
    commitSha: finding.commitSha,
    filePath: finding.filePath,
    lineNumber: finding.lineNumber,
    exposureType: finding.exposure,
  };
}

function enrichRepoProfile(repo: RepoResponse, findingCtx: FindingContext | null, mode: string): RepoProfile {
  return {
    id: repo.id,
    name: repo.name,
    owner: repo.owner,
    status: repo.status,
    lastSyncAt: repo.lastSyncAt,
    scanEnabled: repo.scanEnabled,
    mode,
    visibilityLabel: repo.visibility === "public" ? "public" : "private",
    findingContext: findingCtx,
  };
}

function emptyFindingsSummary(): FindingsSummary {
  return { total: 0, critical_count: 0, high_count: 0, medium_count: 0, low_count: 0, info_count: 0, unresolved_count: 0, oldest_unresolved_date: null };
}

function aggregateFindings(findings: FindingItem[]): FindingsSummary {
  if (findings.length === 0) return emptyFindingsSummary();
  const unresolved = findings.filter((f) => f.status !== "resolved");
  const dates = unresolved.map((f) => f.createdAt).filter(Boolean).sort();
  return {
    total: findings.length,
    critical_count: findings.filter((f) => f.severity === "critical").length,
    high_count: findings.filter((f) => f.severity === "high").length,
    medium_count: findings.filter((f) => f.severity === "medium").length,
    low_count: findings.filter((f) => f.severity === "low").length,
    info_count: findings.filter((f) => f.severity === "info").length,
    unresolved_count: unresolved.length,
    oldest_unresolved_date: dates[0] ?? null,
  };
}

function computeRiskAssessment(
  summary: FindingsSummary,
  profile: RepoProfile,
  params: PreventSecurityContextParams,
): RiskAssessment {
  let blast_radius: string;
  if (summary.critical_count > 0) blast_radius = "CRITICAL";
  else if (summary.high_count > 0) blast_radius = "HIGH";
  else if (summary.unresolved_count > 0) blast_radius = "MEDIUM";
  else blast_radius = "LOW";

  const exposure_risk =
    profile.visibilityLabel === "public" && summary.unresolved_count > 0
      ? "PUBLIC_EXPOSURE"
      : "INTERNAL_ONLY";

  const recommended_actions: string[] = [
    `Verify Sentry Prevent integration is active for ${params.owner}`,
  ];
  if (blast_radius === "CRITICAL" || blast_radius === "HIGH") {
    recommended_actions.push(`Immediately rotate all exposed secrets in ${profile.name}`);
  }
  if (profile.status !== "active") {
    recommended_actions.push("Enable scanning for this repository in Sentry Prevent settings");
  }
  if (exposure_risk === "PUBLIC_EXPOSURE") {
    recommended_actions.push("Audit git history for scraping exposure — public repository with active unresolved secrets");
  }
  return { blast_radius, exposure_risk, recommended_actions };
}

// ─── Output helpers ───────────────────────────────────────────────

function buildContent(
  vcsIntegrations: IntegrationItem[],
  findingCtx: FindingContext | null,
  repoProfile: RepoProfile | null,
  summary: FindingsSummary,
  risk: RiskAssessment | null,
  params: PreventSecurityContextParams,
  mode: string,
): string {
  const repoName = repoProfile?.name ?? params.repository ?? "unknown";
  const lines: string[] = [
    `Security context for ${params.owner}/${repoName} — ${mode} mode — ${summary.total} findings (${summary.unresolved_count} unresolved)`,
    "",
    "## Integration Health",
  ];

  if (vcsIntegrations.length === 0) {
    lines.push("No integrations found.");
  } else {
    const headers = ["Provider", "Name", "Status", "Integration ID"];
    const rows: Record<string, string>[] = vcsIntegrations.map((i) => ({
      "Provider": i.provider.key,
      "Name": i.name,
      "Status": i.status,
      "Integration ID": i.id,
    }));
    lines.push(formatCSV(headers, rows));
  }

  if (findingCtx) {
    lines.push("", "## Finding Details");
    lines.push(`Finding ID: ${findingCtx.findingId}`);
    lines.push(`Secret Type: ${findingCtx.secretType}`);
    lines.push(`Severity: ${findingCtx.severity}`);
    lines.push(`Status: ${findingCtx.status}`);
    lines.push(`Commit SHA: ${findingCtx.commitSha}`);
    lines.push(`File Path: ${findingCtx.filePath}`);
    lines.push(`Line Number: ${String(findingCtx.lineNumber)}`);
    lines.push(`Exposure Type: ${findingCtx.exposureType}`);
  }

  if (repoProfile) {
    lines.push("", "## Repository Profile");
    lines.push(`Repository: ${repoProfile.name}`);
    lines.push(`Owner: ${repoProfile.owner}`);
    lines.push(`Status: ${repoProfile.status}`);
    lines.push(`Scan Enabled: ${String(repoProfile.scanEnabled)}`);
    lines.push(`Visibility: ${repoProfile.visibilityLabel}`);
    lines.push(`Mode: ${repoProfile.mode}`);
    lines.push(`Last Sync: ${repoProfile.lastSyncAt}`);

    lines.push("", "## Findings Blast Radius");
    const blastHeaders = ["Severity", "Count", "Unresolved"];
    const blastRows: Record<string, string>[] = [
      { "Severity": "critical", "Count": String(summary.critical_count), "Unresolved": "--" },
      { "Severity": "high", "Count": String(summary.high_count), "Unresolved": "--" },
      { "Severity": "medium", "Count": String(summary.medium_count), "Unresolved": "--" },
      { "Severity": "low", "Count": String(summary.low_count), "Unresolved": "--" },
      { "Severity": "info", "Count": String(summary.info_count), "Unresolved": "--" },
      { "Severity": "total", "Count": String(summary.total), "Unresolved": String(summary.unresolved_count) },
    ];
    lines.push(formatCSV(blastHeaders, blastRows));
  }

  if (risk) {
    lines.push("", "## Risk Assessment");
    lines.push(`Blast Radius: ${risk.blast_radius}`);
    lines.push(`Exposure Risk: ${risk.exposure_risk}`);
    lines.push("", "Recommended Actions:");
    for (const action of risk.recommended_actions) {
      lines.push(`- ${action}`);
    }
  }

  return lines.join("\n");
}

function buildHints(
  vcsIntegrations: IntegrationItem[],
  repoProfile: RepoProfile | null,
  risk: RiskAssessment | null,
  summary: FindingsSummary,
  params: PreventSecurityContextParams,
): string[] {
  const hints: string[] = [
    "PreventRepository owner is the VCS organization slug (e.g., a GitHub organization name or GitLab group name). This is NOT the Sentry organization slug — it is the external VCS org identity.",
    "Finding severity levels in Sentry Prevent: critical, high, medium, low, info.",
    "Repository status values: active = scanning enabled, inactive = scanning disabled, pending = initial scan queued.",
    "Sentry Prevent owner scoping: all repository scan endpoints require the {owner} path parameter representing the VCS org slug. Requires a configured GitHub App or GitLab integration on the Sentry organization.",
  ];

  if (vcsIntegrations.length === 0) {
    hints.push(`No active ${params.provider ?? "github"} integration found. Repository scanning requires an installed and authorized VCS integration in Sentry organization settings.`);
  }
  if (risk?.blast_radius === "CRITICAL") {
    hints.push(`${summary.critical_count} critical-severity findings detected in ${repoProfile?.name ?? params.repository ?? "repository"}. Rotate all exposed secrets immediately and audit full commit history for additional exposure.`);
  }
  if (risk?.exposure_risk === "PUBLIC_EXPOSURE") {
    hints.push(`Repository ${repoProfile?.name ?? params.repository ?? "repository"} is public with unresolved findings. Exposed secrets may have already been scraped by automated credential-harvesting bots — treat as compromised.`);
  }
  if (repoProfile && repoProfile.status !== "active") {
    hints.push(`Repository scanning is not active for ${repoProfile.name}. Findings data may be stale or incomplete — enable scanning in Sentry Prevent settings before relying on blast-radius analysis.`);
  }

  return hints;
}

// ─── Handler ──────────────────────────────────────────────────────

export const preventSecurityContextHandler = async (
  rawParams: PreventSecurityContextParams,
  ctx: ToolContext<SentryClient>,
): Promise<ToolResult & { pagination?: unknown }> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "organization_slug");
  validateRequiredString(p, "owner");
  const params = rawParams as unknown as PreventSecurityContextParams;
  const isFindingMode = Boolean(params.finding_id);

  // Step 1: Fetch — mode-dependent parallel calls
  let integrations: IntegrationItem[] = [];
  let finding: FindingResponse | null = null;
  let repositories: RepoListItem[] = [];

  if (isFindingMode) {
    const [r1, r2] = await Promise.allSettled([
      fetchIntegrations(ctx, params),
      fetchFinding(ctx, params),
    ]);
    integrations = r1.status === "fulfilled" ? r1.value : [];
    if (r2.status === "rejected") throw r2.reason as Error;
    finding = r2.value;
  } else {
    const [r1, r3] = await Promise.allSettled([
      fetchIntegrations(ctx, params),
      fetchRepositories(ctx, params),
    ]);
    integrations = r1.status === "fulfilled" ? r1.value : [];
    if (r1.status === "rejected" && r3.status === "rejected") {
      throw noDataError("Integration", "organization query");
    }
    repositories = r3.status === "fulfilled" ? r3.value : [];
  }

  // Step 2: t1 — filter integrations by provider
  const { vcsIntegrations } = filterIntegrations(integrations, params.provider ?? "github");

  // Step 3: t2 — extract finding context, determine mode
  const findingCtx = extractFindingContext(finding);
  const mode = findingCtx ? "CRITICAL_FINDING" : "ONBOARDING";

  // Step 4: Fetch c4 + c5 sequentially (c4 depends on mode, c5 depends on c4)
  const repoOwner = finding?.owner ?? params.owner;
  const repoName = finding?.repository ?? params.repository ?? null;

  let repoProfile: RepoProfile | null = null;
  let findingsSummary: FindingsSummary = emptyFindingsSummary();

  if (repoName) {
    const repoResp = await fetchRepository(ctx, params.organization_slug, repoOwner, repoName);
    repoProfile = enrichRepoProfile(repoResp, findingCtx, mode);

    const [r5] = await Promise.allSettled([
      fetchRepositoryFindings(ctx, params.organization_slug, repoResp.owner, repoResp.name),
    ]);
    const repoFindings = r5.status === "fulfilled" ? r5.value : [];
    findingsSummary = aggregateFindings(repoFindings);
  }

  // Step 5: t5 — compute risk assessment
  const risk = repoProfile
    ? computeRiskAssessment(findingsSummary, repoProfile, params)
    : null;

  // Step 6: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const totalItems = vcsIntegrations.length + (repoProfile ? 1 : 0);
  const shownItems = Math.min(totalItems, maxResults);

  const content = buildContent(vcsIntegrations, findingCtx, repoProfile, findingsSummary, risk, params, mode);
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, totalItems, shownItems, 0);

  const hints = buildHints(vcsIntegrations, repoProfile, risk, findingsSummary, params);

  void repositories;

  return { content: trimmed, hints, pagination };
};

void PreventSecurityContextInput;
