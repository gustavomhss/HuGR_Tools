import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient } from "../../adapter/client";
import type {
  WafIncidentTriageParams,
  ZoneInfo,
  FirewallRuleRow,
  IpAccessRuleRow,
  RulesetRow,
  RuleSummary,
} from "./types.js";
import {
  enforceTokenBudget,
  getTokenBudget,
  getMaxResults,
} from "../../adapter/cloudflare-output.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";

// ─── Raw API response shapes ─────────────────────────────────────

interface RawZone {
  id: string;
  name: string;
  status: string;
  account: { id: string; name: string };
  plan: { name: string; legacy_id: string };
  meta: { step: number; phishing_detected: boolean };
}

interface RawFirewallRule {
  id: string;
  description: string;
  action: string;
  priority: number;
  paused: boolean;
  filter: { id: string; expression: string; paused: boolean; description: string };
}

interface RawIpAccessRule {
  id: string;
  notes: string;
  mode: string;
  configuration: { target: string; value: string };
  scope: { id: string; name: string; type: string };
}

interface RawRuleset {
  id: string;
  name: string;
  description: string;
  kind: string;
  version: string;
  last_updated: string;
  phase: string;
}

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchZone(ctx: ToolContext<CloudflareClient>, zoneId: string): Promise<{ result: RawZone }> {
  return (await ctx.provider.get<RawZone>(`/zones/${zoneId}`)) as unknown as { result: RawZone };
}

async function fetchFirewallRules(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<{ result: RawFirewallRule[] }> {
  return (await ctx.provider.get<RawFirewallRule[]>(
    `/zones/${zoneId}/firewall/rules`,
  )) as unknown as { result: RawFirewallRule[] };
}

async function fetchIpAccessRules(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<{ result: RawIpAccessRule[] }> {
  return (await ctx.provider.get<RawIpAccessRule[]>(
    `/zones/${zoneId}/firewall/access_rules/rules`,
  )) as unknown as { result: RawIpAccessRule[] };
}

async function fetchRulesets(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<{ result: RawRuleset[] }> {
  return (await ctx.provider.get<RawRuleset[]>(
    `/zones/${zoneId}/rulesets`,
  )) as unknown as { result: RawRuleset[] };
}

// ─── Transform helpers ───────────────────────────────────────────

function extractZoneInfo(raw: RawZone): ZoneInfo {
  return {
    id: raw.id,
    name: raw.name,
    status: raw.status,
    accountId: raw.account.id,
    accountName: raw.account.name,
    planName: raw.plan.name,
    planId: raw.plan.legacy_id,
    phishingDetected: raw.meta.phishing_detected,
  };
}

function extractFirewallRules(raw: RawFirewallRule[]): FirewallRuleRow[] {
  return [...raw]
    .sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0))
    .map((r) => ({
      priority: String(r.priority ?? 0),
      action: r.action,
      description: r.description ?? "",
      expression: r.filter?.expression ?? "",
      status: r.paused ? "Paused" : "Active",
    }));
}

function extractIpAccessRules(raw: RawIpAccessRule[]): IpAccessRuleRow[] {
  return raw.map((r) => ({
    mode: r.mode,
    target: r.configuration?.target ?? "",
    value: r.configuration?.value ?? "",
    notes: r.notes ?? "",
    scope: `${r.scope?.name ?? ""} (${r.scope?.type ?? ""})`,
  }));
}

function extractRulesets(raw: RawRuleset[]): RulesetRow[] {
  const validKinds = new Set(["zone", "managed", "root", "custom"]);
  return raw
    .filter((r) => validKinds.has(r.kind))
    .map((r) => ({
      name: r.name,
      kind: r.kind,
      phase: r.phase,
      version: r.version,
      lastUpdated: r.last_updated,
    }));
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeRuleSummary(
  firewallRules: FirewallRuleRow[],
  rulesets: RulesetRow[],
): RuleSummary {
  const challengeActions = new Set(["challenge", "js_challenge", "managed_challenge"]);
  return {
    totalCount: firewallRules.length,
    blockCount: firewallRules.filter((r) => r.action === "block").length,
    allowCount: firewallRules.filter((r) => r.action === "allow").length,
    challengeCount: firewallRules.filter((r) => challengeActions.has(r.action)).length,
    pausedCount: firewallRules.filter((r) => r.status === "Paused").length,
    managedRulesetCount: rulesets.filter((r) => r.kind === "managed").length,
  };
}

// ─── Format helpers ───────────────────────────────────────────────

function formatZoneOverview(zone: ZoneInfo): string {
  return [
    `Zone: ${zone.name}`,
    `Zone ID: ${zone.id}`,
    `Status: ${zone.status}`,
    `Account: ${zone.accountName} (${zone.accountId})`,
    `Plan: ${zone.planName}`,
    `Phishing Detected: ${zone.phishingDetected}`,
  ].join("\n");
}

// ─── Handler ─────────────────────────────────────────────────────

export const wafIncidentTriageHandler = async (
  rawParams: WafIncidentTriageParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as WafIncidentTriageParams;

  if (!params.zone_id || typeof params.zone_id !== "string" || params.zone_id.trim() === "") {
    throw noDataError("Zone", "empty or missing zone_id");
  }

  // ── Step 1: Fetch data ──────────────────────────────────────
  // c1 is CRITICAL — must succeed before c2/c3/c4 are attempted
  const zoneResponse = await fetchZone(ctx, params.zone_id);
  if (!zoneResponse.result) {
    throw noDataError("Zone", params.zone_id);
  }

  // c2/c3/c4 in parallel; c3 is ENRICHMENT — degrade gracefully on failure
  const [r2, r3, r4] = await Promise.allSettled([
    fetchFirewallRules(ctx, params.zone_id),
    fetchIpAccessRules(ctx, params.zone_id),
    fetchRulesets(ctx, params.zone_id),
  ]);

  const firewallRulesRaw = r2.status === "fulfilled" ? r2.value.result : [];
  const ipAccessRulesRaw = r3.status === "fulfilled" ? r3.value.result : [];
  const rulesetsRaw = r4.status === "fulfilled" ? r4.value.result : [];

  const degraded: string[] = [];
  if (r2.status === "rejected") degraded.push("FirewallRule");
  if (r3.status === "rejected") degraded.push("IpAccessRule");
  if (r4.status === "rejected") degraded.push("Ruleset");

  // ── Step 2: Transform ───────────────────────────────────────
  const zoneInfo = extractZoneInfo(zoneResponse.result);
  const firewallRules = extractFirewallRules(firewallRulesRaw);
  const ipAccessRules = extractIpAccessRules(ipAccessRulesRaw);
  const rulesets = extractRulesets(rulesetsRaw);
  const ruleSummary = computeRuleSummary(firewallRules, rulesets);

  // ── Step 3: Format output ───────────────────────────────────
  const contextLine = `Zone ${zoneInfo.name} (${zoneInfo.id}) — ${firewallRules.length} firewall rules, ${ipAccessRules.length} IP access rules, ${rulesets.length} rulesets`;
  const budget = getTokenBudget("concise", ctx.env);
  const maxRows = getMaxResults("concise");

  const shownRules = firewallRules.slice(0, maxRows);
  const firewallCsvRows: Record<string, string>[] = shownRules.map((r) => ({
    priority: r.priority,
    action: r.action,
    description: r.description,
    expression: r.expression,
    status: r.status,
  }));
  const firewallCsv = firewallRules.length > 0
    ? formatCSV(["priority", "action", "description", "expression", "status"], firewallCsvRows)
    : "(no firewall rules configured)";

  const shownIpRules = ipAccessRules.slice(0, maxRows);
  const ipAccessCsvRows: Record<string, string>[] = shownIpRules.map((r) => ({
    mode: r.mode,
    target: r.target,
    value: r.value,
    notes: r.notes,
    scope: r.scope,
  }));
  const ipAccessCsv = ipAccessRules.length > 0
    ? formatCSV(["mode", "target", "value", "notes", "scope"], ipAccessCsvRows)
    : "(no IP access rules configured)";

  const rulesetCsvRows: Record<string, string>[] = rulesets.map((r) => ({
    name: r.name,
    kind: r.kind,
    phase: r.phase,
    version: r.version,
    lastUpdated: r.lastUpdated,
  }));
  const rulesetCsv = rulesets.length > 0
    ? formatCSV(["name", "kind", "phase", "version", "lastUpdated"], rulesetCsvRows)
    : "(no WAF rulesets configured)";

  const rawContent = [
    contextLine,
    "",
    "## Zone Security Overview",
    formatZoneOverview(zoneInfo),
    "",
    "## Firewall Rules",
    firewallCsv,
    "",
    "## IP Access Rules",
    ipAccessCsv,
    "",
    "## WAF Rulesets",
    rulesetCsv,
  ].join("\n");

  const total = firewallRules.length + ipAccessRules.length + rulesets.length;
  const shown = shownRules.length + shownIpRules.length + rulesets.length;
  const { content, pagination } = enforceTokenBudget(rawContent, budget, total, shown, 0);

  // ── Step 4: Hints ───────────────────────────────────────────
  const hints: string[] = [
    "Firewall rule actions: block, challenge, js_challenge, managed_challenge, allow, log, bypass",
    "IP access rule modes: block, challenge, whitelist (allow), js_challenge",
    "Firewall rule priority: lower number = evaluated first; rules without explicit priority are evaluated last",
    "Paused firewall rules (paused: true) are NOT enforced regardless of action — verify active coverage before assuming protection",
  ];

  if (ruleSummary.blockCount === 0) {
    hints.push("No block-action firewall rules configured — zone has no active custom IP blocking rules");
  }
  if (ruleSummary.pausedCount > 0) {
    hints.push(`${ruleSummary.pausedCount} firewall rule(s) are currently paused and NOT enforcing`);
  }
  if (ruleSummary.managedRulesetCount === 0) {
    hints.push("No managed WAF rulesets active — zone relies exclusively on custom firewall rules");
  }
  if (ipAccessRules.length === 0) {
    hints.push("No IP access rules configured — no zone-level IP allow/block entries");
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content, hints, pagination };
};
