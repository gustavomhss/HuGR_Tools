import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient } from "../../adapter/client";
import { GatewayRuleAuditInput } from "./schema.js";
import type {
  GatewayRuleAuditParams,
  GatewayRule,
  GatewayList,
  GatewayRulesResponse,
  GatewayListsResponse,
  LoggingResponse,
  RulesByType,
  ConflictCandidate,
  ListRefEntry,
  LoggingCoverageEntry,
  AuditSummary,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";

void GatewayRuleAuditInput;

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchGatewayRules(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<GatewayRulesResponse> {
  const resp = await ctx.provider.get<GatewayRule[]>(
    `/accounts/${accountId}/gateway/rules`,
  );
  return { result: resp.result ?? [], result_info: { count: (resp.result ?? []).length } };
}

async function fetchGatewayLists(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<GatewayListsResponse> {
  const resp = await ctx.provider.get<GatewayList[]>(
    `/accounts/${accountId}/gateway/lists`,
  );
  return { result: resp.result ?? [] };
}

async function fetchGatewayLogging(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<LoggingResponse> {
  const resp = await ctx.provider.get<LoggingResponse["result"]>(
    `/accounts/${accountId}/gateway/logging`,
  );
  return { result: resp.result };
}

// ─── Transform helpers ────────────────────────────────────────────

function groupByType(rules: GatewayRule[]): RulesByType {
  const result: RulesByType = { dns: [], http: [], l4: [], other: [] };
  for (const rule of rules) {
    if (rule.traffic_type === "dns") result.dns.push(rule);
    else if (rule.traffic_type === "http") result.http.push(rule);
    else if (rule.traffic_type === "l4") result.l4.push(rule);
    else result.other.push(rule);
  }
  return result;
}

function computeConflictCandidates(rulesByType: RulesByType): ConflictCandidate[] {
  const candidates: ConflictCandidate[] = [];
  const types = ["dns", "http", "l4"] as const;
  for (const type of types) {
    const sorted = [...rulesByType[type]].sort((a, b) => a.precedence - b.precedence);
    for (let i = 0; i < sorted.length - 1; i++) {
      const gap = sorted[i + 1]!.precedence - sorted[i]!.precedence;
      if (gap === 0 || gap === 1) {
        candidates.push({
          type,
          ruleA: { id: sorted[i]!.id, name: sorted[i]!.name, precedence: sorted[i]!.precedence },
          ruleB: { id: sorted[i + 1]!.id, name: sorted[i + 1]!.name, precedence: sorted[i + 1]!.precedence },
          gap,
          risk: gap === 0 ? "CRITICAL" : "HIGH",
        });
      }
    }
  }
  return candidates.sort((a, b) => {
    if (a.risk !== b.risk) return a.risk === "CRITICAL" ? -1 : 1;
    return a.gap - b.gap;
  });
}

const LIST_UUID_RE = /\$([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/gi;

function computeListRefAnalysis(rules: GatewayRule[], lists: GatewayList[]): ListRefEntry[] {
  const knownIds = new Set(lists.map((l) => l.id));
  const knownNames = new Map(lists.map((l) => [l.id, l.name]));
  const entries: ListRefEntry[] = [];
  const seen = new Set<string>();

  for (const rule of rules) {
    const filters = Array.isArray(rule.filters) ? rule.filters : [];
    for (const filter of filters) {
      const str = typeof filter === "string" ? filter : "";
      LIST_UUID_RE.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = LIST_UUID_RE.exec(str)) !== null) {
        const listId = match[1]!;
        const key = `${rule.id}:${listId}`;
        if (seen.has(key)) continue;
        seen.add(key);
        entries.push({
          rule_id: rule.id,
          rule_name: rule.name,
          traffic_type: rule.traffic_type,
          list_id: listId,
          list_name: knownNames.get(listId) ?? null,
          status: knownIds.has(listId) ? "VALID" : "STALE",
        });
      }
    }
  }

  return entries.sort((a, b) => {
    if (a.status !== b.status) return a.status === "STALE" ? -1 : 1;
    return a.rule_name.localeCompare(b.rule_name);
  });
}

function computeLoggingCoverage(
  result: LoggingResponse["result"],
): LoggingCoverageEntry[] {
  const types = ["dns", "http", "l4"] as const;
  if (!result) {
    return types.map((type) => ({ type, log_all: null, log_blocks: null, coverage: "UNAVAILABLE" as const }));
  }
  return types.map((type) => {
    const s = result.settings_by_rule_type?.[type] ?? { log_all: false, log_blocks: false };
    const coverage: LoggingCoverageEntry["coverage"] = s.log_all ? "FULL" : s.log_blocks ? "PARTIAL" : "NONE";
    return { type, log_all: s.log_all, log_blocks: s.log_blocks, coverage };
  });
}

function deriveAge(createdAt: string): string {
  const days = Math.floor((Date.now() - new Date(createdAt).getTime()) / 86_400_000);
  return `${days}d`;
}

function buildSummary(
  allRules: GatewayRule[],
  rulesByType: RulesByType,
  disabledRules: GatewayRule[],
  conflicts: ConflictCandidate[],
  listRefs: ListRefEntry[],
  logging: LoggingCoverageEntry[],
): AuditSummary {
  const staleCount = listRefs.filter((r) => r.status === "STALE").length;
  const noneLogCount = logging.filter((l) => l.coverage === "NONE").length;
  return {
    totalRules: allRules.length,
    byType: {
      dns: rulesByType.dns.length,
      http: rulesByType.http.length,
      l4: rulesByType.l4.length,
      other: rulesByType.other.length,
    },
    disabledCount: disabledRules.length,
    conflictCount: conflicts.length,
    criticalConflictCount: conflicts.filter((c) => c.risk === "CRITICAL").length,
    staleListCount: staleCount,
    loggingGapCount: logging.filter((l) => l.coverage !== "FULL").length,
    issueCount: disabledRules.length + conflicts.length + staleCount + noneLogCount,
    typeCount: (["dns", "http", "l4"] as const).filter((t) => rulesByType[t].length > 0).length,
  };
}

// ─── Output helpers ───────────────────────────────────────────────

function formatSummarySection(summary: AuditSummary, policyRef: string | null): string {
  return [
    "## Audit Summary",
    `Total Rules: ${summary.totalRules}`,
    `By Type: dns=${summary.byType.dns}, http=${summary.byType.http}, l4=${summary.byType.l4}, other=${summary.byType.other}`,
    `Disabled: ${summary.disabledCount}`,
    `Conflicts: ${summary.conflictCount} (${summary.criticalConflictCount} CRITICAL)`,
    `Stale List Refs: ${summary.staleListCount}`,
    `Logging Gaps (non-FULL): ${summary.loggingGapCount}`,
    `Issues Found: ${summary.issueCount}`,
    `Policy Reference: ${policyRef ?? "n/a"}`,
  ].join("\n");
}

function formatDisabledSection(rules: GatewayRule[], maxRows: number): string {
  const shown = rules.slice(0, maxRows);
  if (shown.length === 0) return "";
  const rows: Record<string, string>[] = shown.map((r) => ({
    "Name": r.name,
    "Type": r.traffic_type,
    "Precedence": String(r.precedence),
    "Action": r.action,
    "Age": deriveAge(r.created_at),
  }));
  const csv = formatCSV(
    ["Name", "Type", "Precedence", "Action", "Age"],
    rows,
  );
  return `\n## Disabled Rules (${rules.length})\n${csv}`;
}

function formatConflictSection(conflicts: ConflictCandidate[], maxRows: number): string {
  const shown = conflicts.slice(0, maxRows);
  if (shown.length === 0) return "";
  const rows: Record<string, string>[] = shown.map((c) => ({
    "Type": c.type,
    "Rule A": `${c.ruleA.name} (${c.ruleA.precedence})`,
    "Rule B": `${c.ruleB.name} (${c.ruleB.precedence})`,
    "Precedence Gap": String(c.gap),
    "Risk": c.risk,
  }));
  const csv = formatCSV(
    ["Type", "Rule A", "Rule B", "Precedence Gap", "Risk"],
    rows,
  );
  return `\n## Precedence Conflict Candidates (${conflicts.length})\n${csv}`;
}

function formatListRefSection(refs: ListRefEntry[], maxRows: number): string {
  const stale = refs.filter((r) => r.status === "STALE");
  const shown = refs.slice(0, maxRows);
  if (shown.length === 0) return "";
  const rows: Record<string, string>[] = shown.map((r) => ({
    "Rule Name": r.rule_name,
    "Type": r.traffic_type,
    "List ID": r.list_id,
    "List Name": r.list_name ?? "",
    "Status": r.status,
  }));
  const csv = formatCSV(
    ["Rule Name", "Type", "List ID", "List Name", "Status"],
    rows,
  );
  return `\n## Stale List References (${stale.length} stale of ${refs.length} total)\n${csv}`;
}

function formatLoggingSection(entries: LoggingCoverageEntry[]): string {
  const rows: Record<string, string>[] = entries.map((l) => ({
    "Rule Type": l.type,
    "Log All": l.log_all === null ? "n/a" : String(l.log_all),
    "Log Blocks": l.log_blocks === null ? "n/a" : String(l.log_blocks),
    "Coverage Status": l.coverage,
  }));
  const csv = formatCSV(
    ["Rule Type", "Log All", "Log Blocks", "Coverage Status"],
    rows,
  );
  return `\n## Logging Coverage\n${csv}`;
}

function buildHintsForAudit(
  summary: AuditSummary,
  conflicts: ConflictCandidate[],
  listRefs: ListRefEntry[],
  logging: LoggingCoverageEntry[],
  degraded: string[],
): string[] {
  const hints: string[] = [
    "Gateway rule traffic_type values: 'dns' (DNS filtering), 'http' (HTTP/S inspection), 'l4' (network layer-4 filtering)",
    "Rules with enabled=false are inactive but continue to occupy precedence slots in the evaluation order",
    "Precedence conflict risk levels: CRITICAL = duplicate precedence value in the same traffic_type (non-deterministic evaluation order), HIGH = adjacent rules with a gap of 1",
    "List references in rule filter expressions use wirefilter syntax with UUID format: $list_id",
    "Logging settings are account-wide per rule type — they cannot be configured per individual rule",
  ];
  if (summary.disabledCount > 0) {
    hints.push(
      `${summary.disabledCount} disabled rules detected — review each for safe deletion to reclaim precedence slots and reduce rule inventory clutter`,
    );
  }
  if (conflicts.some((c) => c.risk === "CRITICAL")) {
    hints.push(
      `${summary.criticalConflictCount} CRITICAL precedence conflict(s) found — duplicate precedence values in the same traffic_type cause non-deterministic rule evaluation order; reassign precedence values immediately`,
    );
  } else if (conflicts.some((c) => c.risk === "HIGH")) {
    hints.push(
      `${summary.conflictCount} HIGH precedence conflict candidate(s) detected — rules with a gap of 1 may be accidentally adjacent; review intended evaluation order`,
    );
  }
  const staleCount = listRefs.filter((r) => r.status === "STALE").length;
  if (staleCount > 0) {
    hints.push(
      `${staleCount} stale list reference(s) detected — rules referencing deleted lists will fail to match traffic and may silently pass through unfiltered`,
    );
  }
  const noneCount = logging.filter((l) => l.coverage === "NONE").length;
  if (noneCount > 0) {
    hints.push(
      `${noneCount} rule type(s) have no logging configured — both allowed and blocked traffic events will be invisible in Gateway logs for these types`,
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ──────────────────────────────────────────────────────

export const gatewayRuleAuditHandler = async (
  rawParams: GatewayRuleAuditParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as GatewayRuleAuditParams;

  // Step 1: Fetch (Tier B — Promise.allSettled for all 3 calls)
  const [r1, r2, r3] = await Promise.allSettled([
    fetchGatewayRules(ctx, params.account_id),
    fetchGatewayLists(ctx, params.account_id),
    fetchGatewayLogging(ctx, params.account_id),
  ]);

  // c1 is CRITICAL — rethrow on failure
  if (r1.status === "rejected") {
    throw r1.reason instanceof Error ? r1.reason : new Error(String(r1.reason));
  }

  const allRules: GatewayRule[] = r1.value.result ?? [];

  if (allRules.length === 0) {
    throw noDataError("GatewayRule", "gateway rule audit");
  }

  // c2, c3 are ENRICHMENT — degrade gracefully
  const degraded: string[] = [];
  const lists: GatewayList[] = r2.status === "fulfilled" ? (r2.value.result ?? []) : [];
  if (r2.status === "rejected") degraded.push("GatewayLists");

  const loggingResult = r3.status === "fulfilled" ? r3.value.result : null;
  if (r3.status === "rejected") degraded.push("GatewayLogging");

  // Step 2: Transform
  const rulesByType = groupByType(allRules);
  const disabledRules = allRules
    .filter((r) => !r.enabled)
    .sort((a, b) => a.traffic_type.localeCompare(b.traffic_type) || a.precedence - b.precedence);
  const conflictCandidates = computeConflictCandidates(rulesByType);
  const listRefAnalysis = computeListRefAnalysis(allRules, lists);
  const loggingCoverage = computeLoggingCoverage(loggingResult);
  const summary = buildSummary(
    allRules,
    rulesByType,
    disabledRules,
    conflictCandidates,
    listRefAnalysis,
    loggingCoverage,
  );

  // Step 3: Format output
  const maxRows = getMaxResults("concise");

  const contextLine = `Gateway rule audit for account ${params.account_id}: ${summary.totalRules} rules across ${summary.typeCount} type(s) — ${summary.issueCount} issues found`;
  const content = [
    contextLine,
    "",
    formatSummarySection(summary, params.policy_reference ?? null),
    formatDisabledSection(disabledRules, maxRows),
    formatConflictSection(conflictCandidates, maxRows),
    formatListRefSection(listRefAnalysis, maxRows),
    formatLoggingSection(loggingCoverage),
  ]
    .filter((s) => s !== "")
    .join("\n");

  const shownRows = Math.min(disabledRules.length, maxRows);
  const budget = getTokenBudget("concise", ctx.env);
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, summary.totalRules, shownRows, 0,
  );

  // Step 4: Hints
  const hints = buildHintsForAudit(summary, conflictCandidates, listRefAnalysis, loggingCoverage, degraded);

  return { content: trimmed, hints, pagination };
};
