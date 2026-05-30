import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { PreventWeeklyAuditInput } from "./schema.js";
import type { PreventWeeklyAuditParams } from "./types.js";
import type {
  PreventOwnersResponse,
  PreventRepositoriesResponse,
  PreventSyncStatus,
  PreventFindingsResponse,
  PreventFinding,
  RepositoryWithSync,
  SeverityBuckets,
  SlaBreachedFinding,
  FindingsByRepo,
  AuditSummary,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/sentry-output.js";
import { noDataError, validateRequiredString } from "../../adapter/sentry-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchOwners(
  ctx: ToolContext<SentryClient>,
  params: PreventWeeklyAuditParams,
): Promise<PreventOwnersResponse> {
  return ctx.provider.get<PreventOwnersResponse>(
    `/organizations/${params.organization_slug}/prevent/owners/`,
  );
}

async function fetchRepositories(
  ctx: ToolContext<SentryClient>,
  { org, owner }: { org: string; owner: string },
): Promise<PreventRepositoriesResponse> {
  try {
    return await ctx.provider.get<PreventRepositoriesResponse>(
      `/organizations/${org}/prevent/owner/${owner}/repositories/`,
    );
  } catch {
    return { repositories: [] };
  }
}

async function fetchSyncStatus(
  ctx: ToolContext<SentryClient>,
  { org, owner }: { org: string; owner: string },
): Promise<PreventSyncStatus | null> {
  try {
    return await ctx.provider.get<PreventSyncStatus>(
      `/organizations/${org}/prevent/owner/${owner}/repositories/sync/`,
    );
  } catch {
    return null;
  }
}

async function fetchFindings(
  ctx: ToolContext<SentryClient>,
  params: PreventWeeklyAuditParams,
): Promise<PreventFindingsResponse> {
  return ctx.provider.get<PreventFindingsResponse>(
    `/organizations/${params.organization_slug}/prevent/findings/`,
  );
}

// ─── Compute / Derive helpers ────────────────────────────────────

function buildSyncMap(
  syncResults: PromiseSettledResult<PreventSyncStatus | null>[],
  ownerSlugs: string[],
): Map<string, PreventSyncStatus | null> {
  const map = new Map<string, PreventSyncStatus | null>();
  for (let i = 0; i < ownerSlugs.length; i++) {
    const result = syncResults[i];
    const value = result?.status === "fulfilled" ? result.value : null;
    map.set(ownerSlugs[i]!, value);
  }
  return map;
}

function mergeReposWithSync(
  repoResults: PromiseSettledResult<PreventRepositoriesResponse>[],
  syncMap: Map<string, PreventSyncStatus | null>,
): RepositoryWithSync[] {
  const allRepos: RepositoryWithSync[] = [];
  for (const result of repoResults) {
    const repos = result.status === "fulfilled" ? (result.value.repositories ?? []) : [];
    for (const repo of repos) {
      const sync = syncMap.get(repo.owner) ?? null;
      const syncedAt = sync?.syncedAt ?? null;
      const syncStaleDays = syncedAt
        ? Math.floor((Date.now() - new Date(syncedAt).getTime()) / 86400000)
        : null;
      const syncFailed = syncedAt === null || (syncStaleDays !== null && syncStaleDays > 7);
      allRepos.push({ id: repo.id, name: repo.name, owner: repo.owner, status: repo.status, lastSyncAt: repo.lastSyncAt, syncedAt, syncStaleDays, syncFailed });
    }
  }
  return allRepos;
}

function computeSeverityBuckets(findings: PreventFinding[]): SeverityBuckets {
  let critical = 0, high = 0, medium = 0, low = 0, unknown = 0;
  for (const f of findings) {
    const sev = f.severity.toLowerCase();
    if (sev === "critical") critical++;
    else if (sev === "high") high++;
    else if (sev === "medium") medium++;
    else if (sev === "low") low++;
    else unknown++;
  }
  const total = critical + high + medium + low + unknown;
  const pct = (n: number): number => total > 0 ? Math.round((n / total) * 100) : 0;
  return { critical, high, medium, low, unknown, total, pct_critical: pct(critical), pct_high: pct(high), pct_medium: pct(medium), pct_low: pct(low), pct_unknown: pct(unknown) };
}

function computeSlaBreaches(
  findings: PreventFinding[],
  slaDays: Record<string, number>,
): SlaBreachedFinding[] {
  const now = Date.now();
  const breached: SlaBreachedFinding[] = [];
  for (const f of findings) {
    const ageDays = Math.floor((now - new Date(f.createdAt).getTime()) / 86400000);
    const threshold = slaDays[f.severity.toLowerCase()] ?? 90;
    if (ageDays > threshold) {
      breached.push({ id: f.id, title: f.title, severity: f.severity, status: f.status, repository: f.repository, owner: f.owner, createdAt: f.createdAt, age_days: ageDays });
    }
  }
  return breached.sort((a, b) => b.age_days - a.age_days);
}

function computeFindingsByRepo(findings: PreventFinding[]): FindingsByRepo[] {
  const map = new Map<string, FindingsByRepo>();
  for (const f of findings) {
    let group = map.get(f.repository);
    if (!group) {
      group = { repository: f.repository, owner: f.owner, critical: 0, high: 0, medium: 0, low: 0, total: 0 };
      map.set(f.repository, group);
    }
    const sev = f.severity.toLowerCase();
    if (sev === "critical") group.critical++;
    else if (sev === "high") group.high++;
    else if (sev === "medium") group.medium++;
    else if (sev === "low") group.low++;
    group.total++;
  }
  return [...map.values()].sort((a, b) => b.critical - a.critical || b.high - a.high || b.total - a.total);
}

function buildAuditSummary(
  ownerSlugs: string[],
  repos: RepositoryWithSync[],
  severityBuckets: SeverityBuckets,
  slaBreachedFindings: SlaBreachedFinding[],
  findingsByRepo: FindingsByRepo[],
): AuditSummary {
  const syncFailed = repos.filter(r => r.syncFailed);
  const allSorted = [...repos].sort((a, b) => (b.syncFailed ? 1 : 0) - (a.syncFailed ? 1 : 0) || a.name.localeCompare(b.name));
  return {
    total_repos: repos.length,
    owner_count: ownerSlugs.length,
    repos_with_sync_failure: syncFailed.length,
    total_findings: severityBuckets.total,
    sla_breached_count: slaBreachedFindings.length,
    severity_buckets: severityBuckets,
    sla_breached_findings: slaBreachedFindings,
    findings_by_repo: findingsByRepo,
    sync_failed_repos: syncFailed.sort((a, b) => a.name.localeCompare(b.name)),
    all_repos: allSorted,
    audit_date: new Date().toISOString(),
  };
}

function buildHints(summary: AuditSummary): string[] {
  const hints: string[] = [
    "Sentry Prevent scans for leaked secrets and supply chain vulnerabilities in connected VCS repositories.",
    "SLA thresholds: CRITICAL findings must be remediated within 7 days; HIGH within 14 days; MEDIUM within 30 days; LOW within 90 days.",
    "A sync failure means recent commits may not have been scanned — check VCS integration health if syncStaleDays > 7.",
    "Findings with status 'resolved' or 'ignored' are included in counts; filter by status in follow-up queries for actionable-only views.",
  ];
  const b = summary.severity_buckets;
  if (b.critical > 0) hints.push(`${b.critical} CRITICAL severity finding(s) detected — these have a 7-day SLA and require immediate triage.`);
  if (summary.sla_breached_count > 0) hints.push(`${summary.sla_breached_count} finding(s) have breached their SLA threshold and are overdue for remediation.`);
  if (summary.repos_with_sync_failure > 0) hints.push(`${summary.repos_with_sync_failure} repository owner(s) have stale sync status (>7 days) — findings may not reflect the latest commits.`);
  if (summary.total_findings === 0) hints.push("No findings detected. Confirm that Prevent scanning is active and repositories are connected under the expected VCS owner.");
  return hints;
}

function formatAuditContent(summary: AuditSummary, orgSlug: string, maxResults: number): string {
  const auditDate = summary.audit_date.slice(0, 10);
  const contextLine = `Weekly Prevent audit for ${orgSlug} — ${summary.total_repos} repositories scanned across ${summary.owner_count} VCS owner(s) as of ${auditDate}`;
  const kv = [
    `Audit Date: ${auditDate}`,
    `Organization: ${orgSlug}`,
    `Total Repositories: ${summary.total_repos}`,
    `VCS Owners: ${summary.owner_count}`,
    `Total Findings: ${summary.total_findings}`,
    `SLA Breached: ${summary.sla_breached_count}`,
    `Sync Failures: ${summary.repos_with_sync_failure}`,
  ].join("\n");
  const b = summary.severity_buckets;
  const sevHeaders = ["Severity", "Count", "% of Total"];
  const sevRows: Record<string, string>[] = [
    { "Severity": "CRITICAL", "Count": String(b.critical), "% of Total": `${b.pct_critical}%` },
    { "Severity": "HIGH", "Count": String(b.high), "% of Total": `${b.pct_high}%` },
    { "Severity": "MEDIUM", "Count": String(b.medium), "% of Total": `${b.pct_medium}%` },
    { "Severity": "LOW", "Count": String(b.low), "% of Total": `${b.pct_low}%` },
  ];
  const slaHeaders = ["Repository", "Finding", "Severity", "Age (days)", "Status"];
  const slaRows: Record<string, string>[] = summary.sla_breached_findings.slice(0, maxResults).map(f => ({
    "Repository": f.repository, "Finding": f.title, "Severity": f.severity.toUpperCase(), "Age (days)": String(f.age_days), "Status": f.status,
  }));
  const repoHeaders = ["Repository", "Owner", "Critical", "High", "Medium", "Low", "Total"];
  const repoRows: Record<string, string>[] = summary.findings_by_repo.slice(0, maxResults).map(r => ({
    "Repository": r.repository, "Owner": r.owner, "Critical": String(r.critical), "High": String(r.high), "Medium": String(r.medium), "Low": String(r.low), "Total": String(r.total),
  }));
  const syncHeaders = ["Repository", "Owner", "Sync Status", "Stale Days"];
  const syncRows: Record<string, string>[] = summary.all_repos.slice(0, maxResults).map(r => ({
    "Repository": r.name, "Owner": r.owner, "Sync Status": r.syncFailed ? "STALE/FAILED" : "OK", "Stale Days": r.syncStaleDays !== null ? String(r.syncStaleDays) : "N/A",
  }));
  const slaSection = slaRows.length > 0 ? formatCSV(slaHeaders, slaRows) : "No SLA breaches detected.";
  return [
    contextLine, "",
    "## Audit Summary", kv, "",
    "## Severity Breakdown", formatCSV(sevHeaders, sevRows), "",
    "## SLA Breaches", slaSection, "",
    "## Findings by Repository", repoRows.length > 0 ? formatCSV(repoHeaders, repoRows) : "No findings.", "",
    "## Repository Sync Health", formatCSV(syncHeaders, syncRows),
  ].join("\n");
}

// ─── Handler ─────────────────────────────────────────────────────

export const preventWeeklyAuditHandler = async (
  rawParams: PreventWeeklyAuditParams,
  ctx: ToolContext<SentryClient>,
): Promise<ToolResult & { pagination?: unknown }> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "organization_slug");
  const params = rawParams as unknown as PreventWeeklyAuditParams;

  // Wave 1: owners + findings in parallel (c1 + c4 have no dependencies)
  const [ownersResult, findingsResult] = await Promise.allSettled([
    fetchOwners(ctx, params),
    fetchFindings(ctx, params),
  ]);

  // Prevent (Code Security) endpoints return 404 when the feature is not available
  // or 403 when the plan doesn't include it
  const isPreventUnavailable = (result: PromiseSettledResult<unknown>) => {
    if (result.status !== "rejected") return false;
    const msg = result.reason instanceof Error ? result.reason.message : String(result.reason);
    return msg.includes("404") || msg.includes("403") || msg.includes("Not Found") || msg.includes("Forbidden");
  };

  if (ownersResult.status === "rejected" && isPreventUnavailable(ownersResult)) {
    return {
      content: [
        `Prevent weekly audit for organization "${params.organization_slug}"`,
        "",
        "Status: NOT AVAILABLE",
        "",
        "Sentry Prevent (Code Security) is not available for this organization.",
        "This feature scans connected VCS repositories for leaked secrets and supply chain vulnerabilities.",
        "",
        "Possible reasons:",
        "- The Code Security / Prevent feature is not enabled for your organization",
        "- Your Sentry plan may not include Code Security",
        "- No VCS integrations (GitHub, GitLab, Bitbucket) are connected",
        "",
        "To enable:",
        "1. Go to Organization Settings > Security & Privacy > Code Security",
        "2. Connect a VCS integration if not already connected",
        "3. Enable Prevent scanning for your repositories",
        "",
        "Learn more: https://docs.sentry.io/product/security/",
      ].join("\n"),
      hints: [
        "Sentry Prevent (Code Security) requires VCS integration and may require a specific plan",
        "The /prevent/ API endpoints are not part of the public Sentry API — this feature may not be generally available",
        "Alternative: use Sentry's GitHub integration with code mappings for basic repository linking",
        "Check Organization Settings > Integrations to see connected VCS providers",
      ],
    };
  }

  if (ownersResult.status === "rejected") {
    throw noDataError("PreventOwner", `organization ${params.organization_slug}`);
  }
  if (findingsResult.status === "rejected" && isPreventUnavailable(findingsResult)) {
    // Owners succeeded but findings failed — still return unavailable
    return {
      content: [
        `Prevent weekly audit for organization "${params.organization_slug}"`,
        "",
        "Status: PARTIALLY AVAILABLE",
        "",
        "Prevent owners found but findings API is not accessible.",
        "The Code Security findings endpoint may require additional permissions or plan features.",
      ].join("\n"),
      hints: [
        "Findings API requires Code Security to be fully configured",
        "Check that Prevent scanning is enabled for at least one repository",
      ],
    };
  }
  if (findingsResult.status === "rejected") {
    throw noDataError("PreventFinding", `organization ${params.organization_slug}`);
  }

  // t1: extract and filter owner slugs
  let ownerSlugs = (ownersResult.value.owners ?? []).map(o => o.name);
  if (params.owner) {
    ownerSlugs = ownerSlugs.filter(o => o === params.owner);
    if (ownerSlugs.length === 0) throw noDataError("PreventOwner", `owner ${params.owner}`);
  }

  // Wave 2: fan-out c2 + c3 per owner in parallel
  const n = ownerSlugs.length;
  const wave2 = await Promise.allSettled([
    ...ownerSlugs.map(owner => fetchRepositories(ctx, { org: params.organization_slug, owner })),
    ...ownerSlugs.map(owner => fetchSyncStatus(ctx, { org: params.organization_slug, owner })),
  ]);
  const repoResults = wave2.slice(0, n) as PromiseSettledResult<PreventRepositoriesResponse>[];
  const syncResults = wave2.slice(n) as PromiseSettledResult<PreventSyncStatus | null>[];

  // t2: merge repos with sync status
  const syncMap = buildSyncMap(syncResults, ownerSlugs);
  const repositoriesWithSync = mergeReposWithSync(repoResults, syncMap);

  // t3: severity buckets; t4: SLA breaches; t5: findings by repo
  const findings = findingsResult.value.findings ?? [];
  const severityBuckets = computeSeverityBuckets(findings);
  const slaDays: Record<string, number> = { critical: params.sla_threshold_days, high: 14, medium: 30, low: 90 };
  const slaBreachedFindings = computeSlaBreaches(findings, slaDays);
  const findingsByRepo = computeFindingsByRepo(findings);

  // t6: audit summary
  const auditSummary = buildAuditSummary(ownerSlugs, repositoriesWithSync, severityBuckets, slaBreachedFindings, findingsByRepo);

  // Format output and enforce token budget
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = repositoriesWithSync.length;
  const content = formatAuditContent(auditSummary, params.organization_slug, maxResults);
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, Math.min(total, maxResults), 0);

  const hints = buildHints(auditSummary);

  return { content: trimmed, hints, pagination };
};

void PreventWeeklyAuditInput;
