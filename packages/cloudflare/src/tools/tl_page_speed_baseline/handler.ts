import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient } from "../../adapter/client";
import type {
  PageSpeedBaselineParams,
  AvailabilityApiResponse,
  PagesApiResponse,
  RumSettingsApiResponse,
  RumSiteListApiResponse,
  RumSiteEntry,
  AvailabilityInfo,
  ExistingPages,
  ExistingPageEntry,
  RumStatus,
  RumCoverage,
  RumMatchingSite,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchAvailabilities(
  ctx: ToolContext<CloudflareClient>,
  params: Pick<PageSpeedBaselineParams, "zone_id">,
): Promise<AvailabilityApiResponse> {
  return (await ctx.provider.get<AvailabilityApiResponse["result"]>(
    `/zones/${params.zone_id}/speed_api/availabilities`,
    {},
  )) as unknown as AvailabilityApiResponse;
}

async function fetchPages(
  ctx: ToolContext<CloudflareClient>,
  params: Pick<PageSpeedBaselineParams, "zone_id">,
): Promise<PagesApiResponse> {
  return (await ctx.provider.get<PagesApiResponse["result"]>(
    `/zones/${params.zone_id}/speed_api/pages`,
    {},
  )) as unknown as PagesApiResponse;
}

async function fetchRumSettings(
  ctx: ToolContext<CloudflareClient>,
  params: Pick<PageSpeedBaselineParams, "zone_id">,
): Promise<RumSettingsApiResponse> {
  return (await ctx.provider.get<RumSettingsApiResponse["result"]>(
    `/zones/${params.zone_id}/settings/rum`,
    {},
  )) as unknown as RumSettingsApiResponse;
}

async function fetchRumSites(
  ctx: ToolContext<CloudflareClient>,
  params: Pick<PageSpeedBaselineParams, "account_id">,
): Promise<RumSiteListApiResponse> {
  return (await ctx.provider.get<RumSiteEntry[]>(
    `/accounts/${params.account_id}/rum/site_info/list`,
    { per_page: "50" },
  )) as unknown as RumSiteListApiResponse;
}

// ─── Transform helpers ───────────────────────────────────────────

function extractAvailabilityInfo(response: AvailabilityApiResponse): AvailabilityInfo {
  const { quota, regions } = response.result;
  return {
    planName: quota.plan,
    remainingTests: quota.remainingTests,
    remainingSchedules: quota.remainingSchedules,
    availableRegions: regions,
    quotasPerPlan: quota.quotasPerPlan.value as unknown as Record<string, number>,
  };
}

function filterExistingPages(response: PagesApiResponse, pageUrl: string): ExistingPages {
  const all = response.result ?? [];
  const matched = all.filter(
    (item) => item.url === pageUrl || item.url.includes(pageUrl) || pageUrl.includes(item.url),
  );
  const entries: ExistingPageEntry[] = matched.map((item) => ({
    url: item.url,
    region: item.region.value,
    scheduleFrequency: item.scheduleFrequency,
    latestDesktopScore: item.tests?.[0]?.desktopReport?.performanceScore ?? null,
    latestDate: item.tests?.[0]?.date ?? null,
  }));
  return {
    hasExistingSpeedTest: entries.length > 0,
    matchingEntries: entries,
    allPagesCount: all.length,
  };
}

function extractRumStatus(response: RumSettingsApiResponse): RumStatus {
  const { value, editable } = response.result;
  const enabled: boolean | "manual" =
    value === "on" ? true : value === "off" ? false : "manual";
  return { mode: value, enabled, editable };
}

function filterRumCoverage(
  sites: RumSiteEntry[] | null,
  pageUrl: string,
  zoneId: string,
): RumCoverage {
  if (!sites || sites.length === 0) {
    return { sitesChecked: 0, matchingSites: [], coverageExists: false, error: "RUM site data unavailable" };
  }
  let hostname: string;
  let pathname: string;
  try {
    const parsed = new URL(pageUrl);
    hostname = parsed.hostname;
    pathname = parsed.pathname;
  } catch {
    return { sitesChecked: sites.length, matchingSites: [], coverageExists: false, error: "Invalid page URL" };
  }
  const matching = sites.filter(
    (s) => s.ruleset.zone_tag === zoneId || s.ruleset.zone_name === hostname,
  );
  const enriched: RumMatchingSite[] = matching.map((s) => {
    const coveringRules = (s.rules ?? []).filter(
      (r) => r.host === hostname && (r.paths.includes("/*") || r.paths.includes(pathname)),
    );
    return { site_tag: s.site_tag, ruleset_id: s.ruleset.id, zone_name: s.ruleset.zone_name, ruleCount: (s.rules ?? []).length, coveringRules };
  });
  return {
    sitesChecked: sites.length,
    matchingSites: enriched,
    coverageExists: enriched.some((s) => s.coveringRules.length > 0),
  };
}

function computeSetupActions(
  availInfo: AvailabilityInfo,
  existingPages: ExistingPages,
  rumStatus: RumStatus,
  rumCoverage: RumCoverage,
  params: PageSpeedBaselineParams,
): string[] {
  const actions: string[] = [];
  if (availInfo.remainingTests === 0) {
    actions.push("Quota exhausted: upgrade plan or wait for monthly quota reset before creating speed tests");
  }
  if (availInfo.remainingSchedules === 0) {
    actions.push("Scheduled test quota exhausted: delete an existing schedule before creating a new one");
  }
  if (!existingPages.hasExistingSpeedTest && availInfo.remainingTests > 0) {
    const regions = params.regions ?? availInfo.availableRegions.slice(0, 3).map((r) => r.value);
    actions.push(`Create speed test schedule for ${params.page_url} — recommended frequency: WEEKLY, recommended regions: ${regions.join(", ")}`);
  }
  if (existingPages.hasExistingSpeedTest && existingPages.matchingEntries[0]) {
    const freq = existingPages.matchingEntries[0].scheduleFrequency;
    actions.push(`Speed test already exists for this URL — review existing schedule (frequency: ${freq}) before creating a new one`);
  }
  if (rumStatus.enabled !== true) {
    actions.push(`Enable RUM for zone via PATCH /zones/${params.zone_id}/settings/rum with body {value: "on"}`);
  }
  if (rumStatus.enabled === true && !rumCoverage.coverageExists) {
    actions.push(`Create URL filter rule in RUM site for ${params.page_url} to begin collecting real user metrics`);
  }
  return actions;
}

// ─── Output builders ─────────────────────────────────────────────

function buildSpeedAvailabilitySection(availInfo: AvailabilityInfo): string {
  const headers = ["Plan", "Remaining Tests", "Remaining Schedules", "Available Regions"];
  const rows: Record<string, string>[] = [{
    "Plan": availInfo.planName,
    "Remaining Tests": String(availInfo.remainingTests),
    "Remaining Schedules": String(availInfo.remainingSchedules),
    "Available Regions": availInfo.availableRegions.map((r) => r.value).join(", "),
  }];
  const csv = formatCSV(headers, rows);
  return `## Speed API Availability\n\n${csv}`;
}

function buildExistingTestsSection(existingPages: ExistingPages, maxRows: number): string {
  if (existingPages.matchingEntries.length === 0) {
    return `## Existing Speed Tests\n\nNo existing speed tests found for the target URL.`;
  }
  const shown = existingPages.matchingEntries.slice(0, maxRows);
  const headers = ["URL", "Region", "Schedule", "Latest Desktop Score", "Last Tested"];
  const rows: Record<string, string>[] = shown.map((e) => ({
    "URL": e.url,
    "Region": e.region,
    "Schedule": e.scheduleFrequency,
    "Latest Desktop Score": e.latestDesktopScore !== null ? String(e.latestDesktopScore) : "N/A",
    "Last Tested": e.latestDate ?? "N/A",
  }));
  const csv = formatCSV(headers, rows);
  return `## Existing Speed Tests\n\n${csv}`;
}

function buildRumConfigSection(rumStatus: RumStatus): string {
  const lines = [
    `Mode: ${rumStatus.mode}`,
    `Enabled: ${String(rumStatus.enabled)}`,
    `Editable: ${String(rumStatus.editable)}`,
  ];
  return `## RUM Configuration\n\n${lines.join("\n")}`;
}

function buildRumCoverageSection(rumCoverage: RumCoverage): string {
  if (rumCoverage.error) {
    return `## RUM Site Coverage\n\n${rumCoverage.error} (sites checked: ${rumCoverage.sitesChecked})`;
  }
  if (rumCoverage.matchingSites.length === 0) {
    return `## RUM Site Coverage\n\nNo RUM sites found matching this zone.`;
  }
  const headers = ["Site Tag", "Zone Name", "Rule Count", "URL Coverage"];
  const rows: Record<string, string>[] = rumCoverage.matchingSites.map((s) => ({
    "Site Tag": s.site_tag,
    "Zone Name": s.zone_name,
    "Rule Count": String(s.ruleCount),
    "URL Coverage": s.coveringRules.length > 0 ? "Covered" : "Not covered",
  }));
  const csv = formatCSV(headers, rows);
  return `## RUM Site Coverage\n\n${csv}`;
}

function buildSetupPlanSection(setupActions: string[]): string {
  if (setupActions.length === 0) {
    return `## Baseline Setup Plan\n\nNo setup actions required. Zone is fully configured for page speed baseline monitoring.`;
  }
  const list = setupActions.map((a) => `- ${a}`).join("\n");
  return `## Baseline Setup Plan\n\n${list}`;
}

// ─── Handler ─────────────────────────────────────────────────────

export const pageSpeedBaselineHandler = async (
  rawParams: PageSpeedBaselineParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as PageSpeedBaselineParams;

  // Step 1: Fetch (parallel)
  const [r1, r2, r3, r4] = await Promise.allSettled([
    fetchAvailabilities(ctx, params),
    fetchPages(ctx, params),
    fetchRumSettings(ctx, params),
    fetchRumSites(ctx, params),
  ]);

  if (r1.status === "rejected") throw r1.reason;
  if (r2.status === "rejected") throw r2.reason;
  if (r3.status === "rejected") throw r3.reason;

  const c4Sites: RumSiteEntry[] | null =
    r4.status === "fulfilled" ? (r4.value.result ?? []) : null;

  // Step 2: Transform
  const availInfo = extractAvailabilityInfo(r1.value);
  const existingPages = filterExistingPages(r2.value, params.page_url);
  const rumStatus = extractRumStatus(r3.value);
  const rumCoverage = filterRumCoverage(c4Sites, params.page_url, params.zone_id);
  const setupActions = computeSetupActions(availInfo, existingPages, rumStatus, rumCoverage, params);

  // Step 3: Format output
  const maxTests = getMaxResults("concise");

  const contextLine = `Baseline readiness report for ${params.page_url} in zone ${params.zone_id} — ${setupActions.length} setup action(s) identified`;
  const sections = [
    buildSpeedAvailabilitySection(availInfo),
    buildExistingTestsSection(existingPages, maxTests),
    buildRumConfigSection(rumStatus),
    buildRumCoverageSection(rumCoverage),
    buildSetupPlanSection(setupActions),
  ];
  const content = `${contextLine}\n\n${sections.join("\n\n")}`;

  const budget = getTokenBudget("concise", ctx.env);
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, existingPages.matchingEntries.length, Math.min(existingPages.matchingEntries.length, maxTests), 0,
  );

  // Step 4: Hints
  const hints: string[] = [
    "Speed test schedules can be DAILY or WEEKLY. Pro/Business/Enterprise plans support more test regions than Free.",
    "RUM values: 'on' = enabled globally, 'off' = disabled, 'Manual' = snippet installed manually without zone-wide enablement.",
    "Speed test quota resets monthly. remainingSchedules indicates how many scheduled recurring tests can still be added.",
    "URL filter rules in RUM sites control which pages are tracked. A rule must match the target page hostname and path for RUM data collection to begin.",
  ];

  if (availInfo.remainingTests === 0) {
    hints.push("Speed test quota is exhausted for the current billing period. No new tests can be created until quota resets.");
  }
  if (availInfo.remainingSchedules === 0) {
    hints.push("Scheduled test quota is exhausted. An existing schedule must be deleted before adding a new one.");
  }
  if (existingPages.hasExistingSpeedTest && existingPages.matchingEntries[0]) {
    const freq = existingPages.matchingEntries[0].scheduleFrequency;
    hints.push(`A speed test already exists for this URL (${freq} schedule). Review before creating a duplicate.`);
  }
  if (rumStatus.enabled !== true) {
    hints.push(`RUM is not enabled for this zone (current value: ${rumStatus.mode}). Enable RUM before creating URL filter rules to start collecting real user metrics.`);
  }
  if (rumStatus.enabled === true && !rumCoverage.coverageExists) {
    hints.push("RUM is enabled but no URL filter rule covers the target page. Add a rule to the matching RUM site to begin tracking this URL.");
  }
  if (rumCoverage.error) {
    hints.push(`Partial data: RUM site coverage unavailable — ${rumCoverage.error}`);
  }

  return { content: trimmed, hints, pagination };
};
