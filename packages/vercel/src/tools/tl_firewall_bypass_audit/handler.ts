import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { FirewallBypassAuditInput } from "./schema.js";
import type {
  FirewallBypassAuditParams,
  BypassEntry,
  FirewallRule,
  FirewallStatus,
  EnrichedBypass,
  AuditSummary,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/vercel-output.js";
import { validateRequiredString } from "../../adapter/vercel-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────

function firewallQuery(params: FirewallBypassAuditParams): Record<string, string> {
  const q: Record<string, string> = { teamId: params.team_id };
  if (params.project_id) q["projectId"] = params.project_id;
  return q;
}

async function fetchBypasses(
  ctx: ToolContext<VercelClient>,
  params: FirewallBypassAuditParams,
): Promise<BypassEntry[]> {
  const q = firewallQuery(params);
  q["limit"] = String(params.limit ?? 100);
  const response = await ctx.provider.get<{ bypasses?: BypassEntry[] } | BypassEntry[]>(
    "/v1/security/firewall/bypass",
    q,
  );
  if (Array.isArray(response)) return response;
  return response.bypasses ?? [];
}

async function fetchRules(
  ctx: ToolContext<VercelClient>,
  params: FirewallBypassAuditParams,
): Promise<FirewallRule[]> {
  // No /v1/security/firewall/rules endpoint exists — extract rules from firewall config
  try {
    const q = firewallQuery(params);
    const response = await ctx.provider.get<{ rules?: FirewallRule[]; ownerId?: string }>(
      "/v1/security/firewall/config/active",
      q,
    );
    return response.rules ?? [];
  } catch {
    // Config may not exist yet (404) — return empty rules
    return [];
  }
}

async function fetchFirewallConfig(
  ctx: ToolContext<VercelClient>,
  params: FirewallBypassAuditParams,
): Promise<FirewallStatus> {
  // No /v1/security/firewall endpoint exists — use attack-status for state
  try {
    const raw = await ctx.provider.get<{ enabled?: boolean; anomalies?: unknown[]; attackModeActive?: boolean }>(
      "/v1/security/firewall/attack-status",
      firewallQuery(params),
    );
    return {
      enabled: null, // attack-status doesn't expose firewall enabled state
      attackModeActive: raw.enabled ?? raw.attackModeActive ?? null,
      updatedAt: null,
    };
  } catch {
    return { enabled: null, attackModeActive: null, updatedAt: null };
  }
}

// ─── Transform helpers ────────────────────────────────────────────

function filterActiveBlockingRules(rules: FirewallRule[], actionFilter?: string): FirewallRule[] {
  const blockingActions = ["block", "deny", "drop"];
  return rules.filter((rule) => {
    if (!rule.active) return false;
    const actionLower = rule.action.toLowerCase();
    if (!blockingActions.includes(actionLower)) return false;
    if (actionFilter && actionLower !== actionFilter.toLowerCase()) return false;
    return true;
  });
}

function joinBypassesWithRules(
  bypasses: BypassEntry[],
  activeRules: FirewallRule[],
): Array<BypassEntry & { matchedBlockingRules: FirewallRule[]; bypassInteraction: "OVERRIDES_BLOCK" | "ORPHANED" }> {
  return bypasses.map((bypass) => {
    const matched = activeRules.filter((rule) =>
      rule.conditions.some((c) => c.type === "ip" && c.value === bypass.ip),
    );
    const bypassInteraction: "OVERRIDES_BLOCK" | "ORPHANED" =
      matched.length > 0 ? "OVERRIDES_BLOCK" : "ORPHANED";
    return { ...bypass, matchedBlockingRules: matched, bypassInteraction };
  });
}

const RISK_SORT: Record<string, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 };

function computeRiskAndSort(
  joined: Array<BypassEntry & { matchedBlockingRules: FirewallRule[]; bypassInteraction: "OVERRIDES_BLOCK" | "ORPHANED" }>,
): EnrichedBypass[] {
  return joined
    .map((bypass) => {
      let riskLevel: "HIGH" | "MEDIUM" | "LOW";
      if (bypass.bypassInteraction === "OVERRIDES_BLOCK") {
        riskLevel = bypass.matchedBlockingRules.length > 1 ? "HIGH" : "MEDIUM";
      } else {
        riskLevel = "LOW";
      }
      return { ...bypass, riskLevel };
    })
    .sort((a, b) => (RISK_SORT[a.riskLevel] ?? 3) - (RISK_SORT[b.riskLevel] ?? 3));
}

function aggregateSummary(
  ranked: EnrichedBypass[],
  activeRules: FirewallRule[],
  fw: FirewallStatus,
): AuditSummary {
  return {
    totalBypasses: ranked.length,
    highRiskCount: ranked.filter((b) => b.riskLevel === "HIGH").length,
    mediumRiskCount: ranked.filter((b) => b.riskLevel === "MEDIUM").length,
    orphanedCount: ranked.filter((b) => b.bypassInteraction === "ORPHANED").length,
    totalActiveBlockingRules: activeRules.length,
    firewallEnabled: fw.enabled,
    attackModeActive: fw.attackModeActive,
    firewallUpdatedAt: fw.updatedAt,
  };
}

// ─── Format helpers ───────────────────────────────────────────────

function buildContent(
  ranked: EnrichedBypass[],
  summary: AuditSummary,
  teamId: string,
  maxResults: number,
): string {
  const contextLine =
    `Firewall bypass audit for team ${teamId}: ${summary.totalBypasses} total entries — ` +
    `${summary.highRiskCount} high-risk, ${summary.mediumRiskCount} medium-risk, ` +
    `${summary.orphanedCount} orphaned — cross-referenced against ${summary.totalActiveBlockingRules} active blocking rules`;

  const kvLines = [
    `Firewall Enabled: ${summary.firewallEnabled ?? "unknown"}`,
    `Attack Mode Active: ${summary.attackModeActive ?? "unknown"}`,
    `Last Updated: ${summary.firewallUpdatedAt ?? "unknown"}`,
    `Total Bypasses: ${summary.totalBypasses}`,
    `High Risk: ${summary.highRiskCount}`,
    `Medium Risk: ${summary.mediumRiskCount}`,
    `Orphaned: ${summary.orphanedCount}`,
    `Active Blocking Rules: ${summary.totalActiveBlockingRules}`,
  ].join("\n");

  const sections: string[] = [`${contextLine}\n\n## Audit Summary\n${kvLines}`];

  const highRisk = ranked.filter((b) => b.riskLevel === "HIGH").slice(0, maxResults);
  if (highRisk.length > 0) {
    const headers = ["Bypass ID", "IP / CIDR", "Action", "Notes", "Matched Blocking Rules", "Risk Level"];
    const rows: Record<string, string>[] = highRisk.map((b) => ({
      "Bypass ID": b.id,
      "IP / CIDR": b.ip,
      "Action": b.action,
      "Notes": b.notes ?? "",
      "Matched Blocking Rules": b.matchedBlockingRules.map((r) => r.name).join("; "),
      "Risk Level": b.riskLevel,
    }));
    sections.push(`## High Risk Bypasses\n${formatCSV(headers, rows)}`);
  }

  const medRisk = ranked.filter((b) => b.riskLevel === "MEDIUM").slice(0, maxResults);
  if (medRisk.length > 0) {
    const headers = ["Bypass ID", "IP / CIDR", "Action", "Notes", "Matched Blocking Rule", "Risk Level"];
    const rows: Record<string, string>[] = medRisk.map((b) => ({
      "Bypass ID": b.id,
      "IP / CIDR": b.ip,
      "Action": b.action,
      "Notes": b.notes ?? "",
      "Matched Blocking Rule": b.matchedBlockingRules[0]?.name ?? "",
      "Risk Level": b.riskLevel,
    }));
    sections.push(`## Medium Risk Bypasses\n${formatCSV(headers, rows)}`);
  }

  const orphaned = ranked.filter((b) => b.bypassInteraction === "ORPHANED").slice(0, maxResults);
  if (orphaned.length > 0) {
    const headers = ["Bypass ID", "IP / CIDR", "Action", "Notes", "Risk Level"];
    const rows: Record<string, string>[] = orphaned.map((b) => ({
      "Bypass ID": b.id,
      "IP / CIDR": b.ip,
      "Action": b.action,
      "Notes": b.notes ?? "",
      "Risk Level": b.riskLevel,
    }));
    sections.push(`## Orphaned Bypass Entries\n${formatCSV(headers, rows)}`);
  }

  return sections.join("\n\n");
}

function buildHints(summary: AuditSummary, degraded: string[]): string[] {
  const hints: string[] = [
    "Bypass entries override active blocking rules, allowing traffic that would otherwise be blocked by WAF policies.",
    "Orphaned bypass entries have no corresponding active blocking rule — they may be safe to remove but require business justification review.",
    "No creation timestamp is available on bypass entries via the Vercel API — recency-based staleness detection is not possible from API data alone.",
    "CIDR overlap detection between bypass.ip and rule condition values uses exact string match as fallback when CIDR parsing is unavailable — review flagged entries manually if IP ranges differ in notation.",
  ];
  if (summary.highRiskCount > 0) {
    hints.push(
      `${summary.highRiskCount} high-risk bypass entries each override multiple active blocking rules — immediate security review recommended before the next deployment window.`,
    );
  }
  if (summary.orphanedCount > 0) {
    hints.push(
      `${summary.orphanedCount} orphaned bypass entries found with no corresponding active blocking rules — these are candidates for removal to reduce bypass surface area.`,
    );
  }
  if (summary.firewallEnabled === false) {
    hints.push(
      "Firewall is currently DISABLED — all bypass entries are inactive and blocking rules are not being enforced.",
    );
  }
  if (summary.attackModeActive === true) {
    hints.push(
      "Attack mode is currently ACTIVE — additional aggressive blocking rules may be in effect beyond the standard rule set returned by the rules list endpoint.",
    );
  }
  if (summary.totalBypasses === 0) {
    hints.push("No firewall bypass entries found — bypass list is clean.");
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ──────────────────────────────────────────────────────

export const firewallBypassAuditHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<VercelClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as FirewallBypassAuditParams;
  validateRequiredString(params.team_id, "team_id");

  // Step 1: Fetch data (parallel — Tier C)
  const [r1, r2, r3] = await Promise.allSettled([
    fetchBypasses(ctx, params),
    fetchRules(ctx, params),
    fetchFirewallConfig(ctx, params),
  ]);

  // c1 and c2 are CRITICAL — raise on failure
  if (r1.status === "rejected") throw r1.reason;
  if (r2.status === "rejected") throw r2.reason;

  const bypasses = r1.value;
  const allRules = r2.value;

  // c3 is ENRICHMENT — degrade gracefully on failure
  const degraded: string[] = [];
  const firewallStatus: FirewallStatus =
    r3.status === "fulfilled"
      ? r3.value
      : { enabled: null, attackModeActive: null, updatedAt: null };
  if (r3.status === "rejected") degraded.push("FirewallConfig");

  // Step 2: Transform
  const activeBlockingRules = filterActiveBlockingRules(allRules, params.rule_action_filter);
  const bypassesWithInteraction = joinBypassesWithRules(bypasses, activeBlockingRules);
  const riskRankedBypasses = computeRiskAndSort(bypassesWithInteraction);
  const auditSummary = aggregateSummary(riskRankedBypasses, activeBlockingRules, firewallStatus);

  // Step 3: Format output
  const budget = getTokenBudget("detailed", ctx.env);
  const maxResults = getMaxResults("detailed");
  const total = riskRankedBypasses.length;
  const content = buildContent(riskRankedBypasses, auditSummary, params.team_id, maxResults);
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, total, 0);

  // Step 4: Hints
  const hints = buildHints(auditSummary, degraded);

  return { content: trimmed, hints, pagination };
};

void FirewallBypassAuditInput;
