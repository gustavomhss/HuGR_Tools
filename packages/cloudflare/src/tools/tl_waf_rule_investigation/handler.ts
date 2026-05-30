import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import { WafRuleInvestigationInput } from "./schema.js";
import type { WafRuleInvestigationParams } from "./types.js";
import type {
  WafPackage,
  RuleGroup,
  ManagedRuleset,
  WafOverride,
  EnrichedRuleGroup,
  SummaryStats,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchPackages(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<CloudflareResponse<WafPackage[]>> {
  return ctx.provider.get<WafPackage[]>(`/zones/${zoneId}/firewall/waf/packages`);
}

async function fetchGroups(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
  packageId: string,
): Promise<CloudflareResponse<RuleGroup[]>> {
  return ctx.provider.get<RuleGroup[]>(
    `/zones/${zoneId}/firewall/waf/packages/${packageId}/groups`,
  );
}

async function fetchRulesets(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<CloudflareResponse<ManagedRuleset[]>> {
  return ctx.provider.get<ManagedRuleset[]>(`/zones/${zoneId}/rulesets`);
}

async function fetchOverrides(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<CloudflareResponse<WafOverride[]>> {
  return ctx.provider.get<WafOverride[]>(`/zones/${zoneId}/firewall/waf/overrides`);
}

// ─── Transform helpers ───────────────────────────────────────────

function filterManagedRulesets(rulesets: ManagedRuleset[]): ManagedRuleset[] {
  return rulesets
    .filter(
      (rs) =>
        rs.kind === "managed" ||
        rs.phase === "http_request_firewall_managed" ||
        rs.phase === "http_request_firewall_custom",
    )
    .sort(
      (a, b) =>
        new Date(b.last_updated).getTime() - new Date(a.last_updated).getTime(),
    );
}

function buildPackageKv(pkg: WafPackage): string {
  return [
    `name: ${pkg.name}`,
    `description: ${pkg.description ?? "N/A"}`,
    `detection_mode: ${pkg.detection_mode ?? "N/A"}`,
    `sensitivity: ${pkg.sensitivity ?? "N/A"}`,
    `action_mode: ${pkg.action_mode}`,
    `modified_on: ${pkg.modified_on}`,
  ].join("\n");
}

function buildContent(
  packages: WafPackage[],
  groups: EnrichedRuleGroup[],
  rulesets: ManagedRuleset[],
  overrides: WafOverride[],
  stats: SummaryStats,
  zoneId: string,
  maxRows: number,
): string {
  const contextLine =
    `WAF rule investigation for zone ${zoneId}: ` +
    `${stats.package_count} package(s), ${stats.group_count} rule group(s), ` +
    `${stats.managed_ruleset_count} managed ruleset(s), ${stats.override_count} override(s)`;

  const packageKv = packages.map(buildPackageKv).join("\n\n") || "(none)";

  const groupRows: Record<string, string>[] = groups.slice(0, maxRows).map((g) => ({
    "Group Name": g.name,
    "Mode": g.mode,
    "Rules Count": String(g.rules_count),
    "Disabled": g.is_disabled ? "yes" : "no",
  }));
  const groupCsv =
    groupRows.length > 0
      ? formatCSV(["Group Name", "Mode", "Rules Count", "Disabled"], groupRows)
      : "(no rule groups)";

  const rulesetRows: Record<string, string>[] = rulesets.slice(0, maxRows).map((rs) => ({
    "Ruleset Name": rs.name,
    "Phase": rs.phase,
    "Version": rs.version,
    "Last Updated": rs.last_updated,
  }));
  const rulesetCsv =
    rulesetRows.length > 0
      ? formatCSV(["Ruleset Name", "Phase", "Version", "Last Updated"], rulesetRows)
      : "(no managed rulesets)";

  const overrideRows: Record<string, string>[] = overrides.slice(0, maxRows).map((ov) => ({
    "Override ID": ov.id,
    "Description": ov.description,
    "URL Patterns": Array.isArray(ov.urls) ? ov.urls.join(", ") : "",
    "Paused": ov.paused ? "yes" : "no",
  }));
  const overrideCsv =
    overrideRows.length > 0
      ? formatCSV(["Override ID", "Description", "URL Patterns", "Paused"], overrideRows)
      : "(no overrides)";

  return [
    contextLine,
    "",
    "## WAF Package Configuration",
    packageKv,
    "",
    "## Rule Group Activation Status",
    groupCsv,
    "",
    "## Active Managed Rulesets",
    rulesetCsv,
    "",
    "## Existing WAF Override Patterns",
    overrideCsv,
  ].join("\n");
}

function buildHints(
  stats: SummaryStats,
  managedRulesets: ManagedRuleset[],
  degraded: string[],
): string[] {
  const hints: string[] = [
    "WAF rule group modes: 'on' = actively enforced, 'off' = disabled, 'default_off' = off by default unless explicitly enabled",
    "Managed rulesets are updated automatically by Cloudflare; check last_updated timestamps to correlate false positives with recent automatic updates",
    "WAF overrides allow per-URL and per-rule action modifications without disabling entire rule groups — check existing overrides before creating new ones",
    "Legacy WAF packages (firewall/waf/packages) coexist with the newer Rulesets API (/zones/{zone_id}/rulesets) during Cloudflare's migration period",
  ];

  if (stats.disabled_group_count > 0) {
    hints.push(
      `${stats.disabled_group_count} rule group(s) are currently disabled — verify this is intentional and not residual from a previous false-positive workaround`,
    );
  }
  if (stats.override_count > 0) {
    hints.push(
      `${stats.override_count} existing WAF override(s) found — review these patterns before adding new overrides to avoid conflicting or redundant configurations`,
    );
  }
  if (managedRulesets.length === 0) {
    hints.push(
      "No managed WAF rulesets detected on zone rulesets API — this zone may rely exclusively on legacy WAF packages; version history is only available via the Rulesets API",
    );
  }
  if (stats.package_count === 0) {
    hints.push(
      "No WAF packages found for this zone — the zone may not have managed WAF enabled or may be on a plan that does not include legacy WAF packages",
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const wafRuleInvestigationHandler = async (
  rawParams: WafRuleInvestigationParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as WafRuleInvestigationParams;

  // Step 1: Phase 1 — parallel fetch of c1, c3, c4
  const [r1, r3, r4] = await Promise.allSettled([
    fetchPackages(ctx, params.zone_id),
    fetchRulesets(ctx, params.zone_id),
    fetchOverrides(ctx, params.zone_id),
  ]);

  if (r1.status === "rejected" || !(r1.value.result?.length)) {
    throw noDataError("WAF packages", `zone ${params.zone_id}`);
  }

  const packages = r1.value.result;

  // Step 2: Phase 2 — fetch c2 (depends on c1 for package_id)
  const resolvedPkgId = params.package_id ?? packages[0]!.id;
  const groupsResult = await fetchGroups(ctx, params.zone_id, resolvedPkgId);

  // Step 3: Transform
  const degraded: string[] = [];
  const rawRulesets = r3.status === "fulfilled" ? (r3.value.result ?? []) : [];
  const rawOverrides = r4.status === "fulfilled" ? (r4.value.result ?? []) : [];
  if (r3.status === "rejected") degraded.push("Rulesets");
  if (r4.status === "rejected") degraded.push("WAFOverrides");

  const groups = [...(groupsResult.result ?? [])].sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  const managedRulesets = filterManagedRulesets(rawRulesets);
  const enrichedGroups: EnrichedRuleGroup[] = groups.map((g) => ({
    ...g,
    is_disabled: g.mode === "off" || g.mode === "default_off",
  }));

  const stats: SummaryStats = {
    package_count: packages.length,
    group_count: groups.length,
    disabled_group_count: enrichedGroups.filter((g) => g.is_disabled).length,
    managed_ruleset_count: managedRulesets.length,
    override_count: rawOverrides.length,
  };

  // Step 4: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxRows = getMaxResults("concise");
  const content = buildContent(
    packages,
    enrichedGroups,
    managedRulesets,
    rawOverrides,
    stats,
    params.zone_id,
    maxRows,
  );

  const total = Math.max(stats.group_count, stats.managed_ruleset_count, stats.override_count, 1);
  const shown = Math.min(maxRows, total);
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, total, shown, 0,
  );

  // Step 5: Hints
  const hints = buildHints(stats, managedRulesets, degraded);

  return { content: trimmed, hints, pagination };
};

// Ensure schema is referenced for framework registration
void WafRuleInvestigationInput;
