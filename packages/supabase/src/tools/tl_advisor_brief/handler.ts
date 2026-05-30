import type { ToolContext } from "@hugr/kernel/tool";
import type { ToolResult } from "../../types/index.js";
import type { SupabaseProvider } from "../../adapter/client.js";
import { AdvisorBriefInput } from "./schema.js";
import type { AdvisorBriefParams } from "./types.js";
import type {
  ProjectInfo,
  AdvisorItem,
  TaggedAdvisorItem,
  AdvisorRawResponse,
  AdvisorLintItem,
  OutputSections,
} from "./types.js";
import { formatCSV } from "../../adapter/supabase-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/supabase-output.js";

// ─── Constants ────────────────────────────────────────────────────

const SEVERITY_PRIORITY: Record<string, number> = {
  CRITICAL: 0,
  HIGH: 1,
  MEDIUM: 2,
  LOW: 3,
  INFO: 4,
};

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchProject(ctx: ToolContext<SupabaseProvider>, ref: string): Promise<ProjectInfo> {
  return ctx.provider.supabase.get<ProjectInfo>(`/v1/projects/${ref}`);
}

async function fetchAdvisors(
  ctx: ToolContext<SupabaseProvider>,
  ref: string,
  type: "performance" | "security",
): Promise<AdvisorItem[]> {
  const raw = await ctx.provider.supabase.get<AdvisorRawResponse>(
    `/v1/projects/${ref}/advisors/${type}`,
  );
  return extractAdvisors(raw);
}

// ─── Derive / Compute helpers ────────────────────────────────────

function lintToAdvisor(lint: AdvisorLintItem): AdvisorItem {
  // Map Supabase lint level (WARN, ERROR, INFO) to severity (HIGH, CRITICAL, LOW)
  const levelMap: Record<string, string> = { ERROR: "CRITICAL", WARN: "HIGH", INFO: "LOW" };
  return {
    name: lint.name,
    title: lint.title,
    detail: lint.detail || lint.description,
    remediation: lint.remediation ?? "",
    severity: levelMap[lint.level] ?? lint.level,
    categories: lint.categories ?? [],
    cache_key: lint.cache_key,
    metadata: lint.metadata ?? {},
  };
}

function extractAdvisors(raw: AdvisorRawResponse): AdvisorItem[] {
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === "object" && "lints" in raw) {
    return ((raw as { lints: AdvisorLintItem[] }).lints ?? []).map(lintToAdvisor);
  }
  if (raw && typeof raw === "object" && "data" in raw) return (raw as { data: AdvisorItem[] }).data ?? [];
  return [];
}

function sortBySeverity<T extends { severity: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const pa = SEVERITY_PRIORITY[a.severity.toUpperCase()] ?? 999;
    const pb = SEVERITY_PRIORITY[b.severity.toUpperCase()] ?? 999;
    return pa - pb;
  });
}

function computeSections(
  perfRaw: AdvisorItem[],
  secRaw: AdvisorItem[],
  comparePerf: AdvisorItem[],
  compareSec: AdvisorItem[],
  hasCompare: boolean,
): OutputSections {
  // t1/t2: tag with advisor_type
  const perfAdvisors: TaggedAdvisorItem[] = perfRaw.map((a) => ({ ...a, advisor_type: "performance" as const, env: "primary" as const }));
  const secAdvisors: TaggedAdvisorItem[] = secRaw.map((a) => ({ ...a, advisor_type: "security" as const, env: "primary" as const }));

  // t3: merge + tag env=primary
  const primaryAdvisors = [...perfAdvisors, ...secAdvisors];

  // t4: sort by severity
  const ranked = sortBySeverity(primaryAdvisors);

  // t5: compare diff (conditional)
  let compareSection: TaggedAdvisorItem[] = [];
  if (hasCompare) {
    const primaryNames = new Set(primaryAdvisors.map((a) => a.name));
    const cPerf: TaggedAdvisorItem[] = comparePerf.map((a) => ({ ...a, advisor_type: "performance" as const, env: "compare" as const }));
    const cSec: TaggedAdvisorItem[] = compareSec.map((a) => ({ ...a, advisor_type: "security" as const, env: "compare" as const }));
    const allCompare = [...cPerf, ...cSec];
    const diff = allCompare.filter((a) => !primaryNames.has(a.name));
    compareSection = sortBySeverity(diff);
  }

  // t6: aggregate counts
  const primaryPerfSection = ranked.filter((a) => a.advisor_type === "performance");
  const primarySecSection = ranked.filter((a) => a.advisor_type === "security");
  const highSecCount = primarySecSection.filter((a) =>
    ["CRITICAL", "HIGH"].includes((a.severity ?? "").toUpperCase()),
  ).length;

  return {
    primaryPerfSection,
    primarySecSection,
    compareSection,
    totalCount: ranked.length,
    perfCount: primaryPerfSection.length,
    secCount: primarySecSection.length,
    diffCount: compareSection.length,
    highSecCount,
  };
}

function buildSection(title: string, items: TaggedAdvisorItem[], headers: string[], maxItems: number): { csv: string; shown: number } {
  const sliced = items.slice(0, maxItems);
  if (sliced.length === 0) return { csv: `## ${title}\n(no findings)\n`, shown: 0 };
  const rows: Record<string, string>[] = sliced.map((a): Record<string, string> => {
    const row: Record<string, string> = {
      "Severity": a.severity,
      "Title": a.title,
      "Detail": a.detail,
      "Remediation": a.remediation ?? "",
    };
    if (headers.includes("Type")) {
      row["Type"] = a.advisor_type;
    }
    return row;
  });
  return { csv: `## ${title}\n${formatCSV(headers, rows)}\n`, shown: sliced.length };
}

// ─── Handler ─────────────────────────────────────────────────────

export const advisorBriefHandler= async (rawParams: Record<string, unknown>, ctx: ToolContext<SupabaseProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as AdvisorBriefParams;

  // Step 1: Fetch project (CRITICAL — gates all downstream)
  await fetchProject(ctx, params.project_ref);

  // Step 2: Fetch primary advisors in parallel (c2 + c3)
  const [r2, r3] = await Promise.allSettled([
    fetchAdvisors(ctx, params.project_ref, "performance"),
    fetchAdvisors(ctx, params.project_ref, "security"),
  ]);
  const perfRaw = r2.status === "fulfilled" ? r2.value : [];
  const secRaw = r3.status === "fulfilled" ? r3.value : [];
  const degraded: string[] = [];
  if (r2.status === "rejected") degraded.push("PerformanceAdvisor");
  if (r3.status === "rejected") degraded.push("SecurityAdvisor");

  // Step 3: Fetch compare advisors (c4 + c5, optional)
  let comparePerf: AdvisorItem[] = [];
  let compareSec: AdvisorItem[] = [];
  if (params.compare_ref) {
    const [r4, r5] = await Promise.allSettled([
      fetchAdvisors(ctx, params.compare_ref, "performance"),
      fetchAdvisors(ctx, params.compare_ref, "security"),
    ]);
    comparePerf = r4.status === "fulfilled" ? r4.value : [];
    compareSec = r5.status === "fulfilled" ? r5.value : [];
  }

  // Step 4: Transform (t1–t6)
  const sections = computeSections(perfRaw, secRaw, comparePerf, compareSec, !!params.compare_ref);
  const { primaryPerfSection, primarySecSection, compareSection, totalCount, perfCount, secCount, diffCount, highSecCount } = sections;

  // Step 5: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");

  const compareLine = params.compare_ref ? `, compare diff: ${diffCount} new in ${params.compare_ref}` : "";
  const contextLine = `Showing ${totalCount} advisor findings for project ${params.project_ref} (performance: ${perfCount}, security: ${secCount})${compareLine}`;

  const perfOut = buildSection("Performance Advisors", primaryPerfSection, ["Severity", "Title", "Detail", "Remediation"], maxResults);
  const secOut = buildSection("Security Advisors", primarySecSection, ["Severity", "Title", "Detail", "Remediation"], maxResults);
  const cmpOut = buildSection("New Findings in Compare Environment", compareSection, ["Type", "Severity", "Title", "Detail"], maxResults);

  const shownTotal = perfOut.shown + secOut.shown;
  const content = `${contextLine}\n\n${perfOut.csv}${secOut.csv}${cmpOut.csv}`;

  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, totalCount, shownTotal, 0);

  // Step 6: Hints
  const hints: string[] = [
    "Severity levels: CRITICAL > HIGH > MEDIUM > LOW > INFO.",
    "Performance advisors identify database query and index inefficiencies; security advisors identify configuration vulnerabilities.",
    "Advisor findings are generated by Supabase automated analysis of project database state and configuration — they do not reflect real-time metrics.",
    "Use compare_ref to diff advisor findings between a staging and production project before a release.",
  ];
  if (highSecCount > 0) {
    hints.push(`${highSecCount} HIGH or CRITICAL security finding(s) detected — review remediation steps before next production deploy.`);
  }
  if (totalCount === 0) {
    hints.push("No advisor findings returned. Project may have no detectable issues, or the advisor service has not yet analyzed this project.");
  }
  if (diffCount > 0 && params.compare_ref) {
    hints.push(`${diffCount} finding(s) present in compare project (${params.compare_ref}) but not in primary (${params.project_ref}) — review before promoting.`);
  }
  if (totalCount > 20) {
    hints.push("More than 20 findings detected. Prioritize CRITICAL and HIGH severity items for immediate remediation.");
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};

void AdvisorBriefInput;
