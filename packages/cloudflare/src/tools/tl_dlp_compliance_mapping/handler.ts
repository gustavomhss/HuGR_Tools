import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import { DlpComplianceMappingInput } from "./schema.js";
import type {
  DlpComplianceMappingParams,
  DlpProfileListItem,
  DlpProfileDetail,
  DlpEntry,
  GatewayRule,
  EntryLandscape,
  GapAnalysis,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";

void DlpComplianceMappingInput;

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchDlpProfiles(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<DlpProfileListItem[]>> {
  return ctx.provider.get<DlpProfileListItem[]>(
    `/accounts/${accountId}/dlp/profiles`,
  );
}

async function fetchDlpProfileDetail(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  profileId: string,
): Promise<CloudflareResponse<DlpProfileDetail | null>> {
  return ctx.provider.get<DlpProfileDetail | null>(
    `/accounts/${accountId}/dlp/profiles/${profileId}`,
  );
}

async function fetchDlpEntries(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<DlpEntry[]>> {
  return ctx.provider.get<DlpEntry[]>(
    `/accounts/${accountId}/dlp/entries`,
  );
}

async function fetchGatewayRules(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<GatewayRule[]>> {
  return ctx.provider.get<GatewayRule[]>(
    `/accounts/${accountId}/gateway/rules`,
  );
}

// ─── Transformation helpers ───────────────────────────────────────

function annotateAndSortProfiles(
  profiles: DlpProfileListItem[],
  dataCategory: string,
): DlpProfileListItem[] {
  const keyword = dataCategory.toLowerCase();
  const annotated = profiles.map((p) => ({
    ...p,
    relevant:
      p.name.toLowerCase().includes(keyword) ||
      (p.description ?? "").toLowerCase().includes(keyword),
  }));
  return annotated.sort((a, b) => {
    if (a.relevant !== b.relevant) return a.relevant ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

function enrichProfiles(
  allProfiles: DlpProfileListItem[],
  detailedProfile: DlpProfileDetail | null,
): DlpProfileListItem[] {
  if (!detailedProfile) return allProfiles;
  const idx = allProfiles.findIndex((p) => p.id === detailedProfile.id);
  const existing = idx >= 0 ? allProfiles[idx] : undefined;
  if (existing) {
    const result = [...allProfiles];
    result[idx] = { ...detailedProfile, relevant: existing.relevant };
    return result;
  }
  return [detailedProfile, ...allProfiles];
}

function groupAndAnnotateEntries(
  entries: DlpEntry[],
  dataCategory: string,
): EntryLandscape {
  const keyword = dataCategory.toLowerCase();
  const annotate = (e: DlpEntry): DlpEntry => ({
    ...e,
    relevant: e.name.toLowerCase().includes(keyword),
  });
  const sortFn = (a: DlpEntry, b: DlpEntry): number => {
    if (a.relevant !== b.relevant) return a.relevant ? -1 : 1;
    return a.name.localeCompare(b.name);
  };
  const KNOWN = ["predefined", "custom", "integration"];
  return {
    predefined: entries.filter((e) => e.type === "predefined").map(annotate).sort(sortFn),
    custom: entries.filter((e) => e.type === "custom").map(annotate).sort(sortFn),
    integration: entries.filter((e) => e.type === "integration").map(annotate).sort(sortFn),
    other: entries.filter((e) => !KNOWN.includes(e.type)).map(annotate).sort(sortFn),
  };
}

function filterHttpRules(rules: GatewayRule[]): GatewayRule[] {
  const HTTP_ACTIONS = ["l7_override", "block", "allow"];
  return rules
    .filter(
      (r) =>
        Array.isArray(r.filters) &&
        r.filters.includes("http") &&
        HTTP_ACTIONS.includes(r.action),
    )
    .sort((a, b) => a.precedence - b.precedence);
}

function computeGapAnalysis(
  enrichedProfiles: DlpProfileListItem[],
  entryLandscape: EntryLandscape,
  httpRules: GatewayRule[],
): GapAnalysis {
  const relevantProfiles = enrichedProfiles.filter((p) => p.relevant === true);
  const coveredEntryIds = new Set<string>();
  for (const p of relevantProfiles) {
    for (const e of p.entries ?? []) {
      coveredEntryIds.add(e.id);
    }
  }
  const uncoveredPredefined = entryLandscape.predefined.filter(
    (e) => e.relevant === true && !coveredEntryIds.has(e.id),
  );
  const reusableCustomEntries = entryLandscape.custom.filter((e) => e.relevant === true);
  return {
    coveredEntryIds: Array.from(coveredEntryIds),
    uncoveredPredefined,
    reusableCustomEntries,
    availableAttachmentPoints: httpRules.length,
    relevantProfileCount: relevantProfiles.length,
    needsNewProfile: relevantProfiles.length === 0,
  };
}

// ─── Output helpers ───────────────────────────────────────────────

function buildGapAnalysisList(gapAnalysis: GapAnalysis, dataCategory: string): string[] {
  const coveredList =
    gapAnalysis.coveredEntryIds.length > 0
      ? gapAnalysis.coveredEntryIds.join(", ")
      : "None";
  const uncoveredList =
    gapAnalysis.uncoveredPredefined.length > 0
      ? gapAnalysis.uncoveredPredefined.map((e) => e.name).join(", ")
      : "None";
  const reusableList =
    gapAnalysis.reusableCustomEntries.length > 0
      ? gapAnalysis.reusableCustomEntries.map((e) => e.name).join(", ")
      : "None";
  return [
    `- Relevant profile count: ${gapAnalysis.relevantProfileCount}`,
    `- Covered entry IDs: ${coveredList}`,
    `- Uncovered predefined entries (${gapAnalysis.uncoveredPredefined.length}): ${uncoveredList}`,
    `- Reusable custom entries (${gapAnalysis.reusableCustomEntries.length}): ${reusableList}`,
    `- New profile required for '${dataCategory}': ${gapAnalysis.needsNewProfile ? "Yes" : "No"}`,
    `- Gateway HTTP attachment points available: ${gapAnalysis.availableAttachmentPoints}`,
  ];
}

function buildOutputContent(
  contextLine: string,
  profileCsv: string,
  entryCsv: string,
  gatewayCsv: string,
  gapLines: string[],
): string {
  return [
    contextLine,
    "",
    "## DLP Profile Inventory",
    profileCsv,
    "",
    "## Detection Entry Landscape",
    entryCsv,
    "",
    "## Gateway HTTP Rule Attachment Points",
    gatewayCsv,
    "",
    "## Compliance Gap Analysis",
    gapLines.join("\n"),
  ].join("\n");
}

function buildHints(
  gapAnalysis: GapAnalysis,
  dataCategory: string,
  degraded: string[],
): string[] {
  const hints: string[] = [
    "DLP entry types: 'predefined' = Cloudflare-maintained detectors, 'custom' = account-defined regex patterns, 'integration' = third-party data connectors.",
    "A DLP profile groups multiple entries and is referenced by Zero Trust Gateway HTTP rules for inline traffic inspection.",
    "Pattern validation endpoint (/accounts/{account_id}/dlp/patterns/validate) checks regex syntax only — no sample payload testing is available before deploying to production traffic.",
  ];
  if (gapAnalysis.needsNewProfile) {
    hints.push(
      `No existing DLP profiles match '${dataCategory}' — a new custom profile must be created before any gateway HTTP rule can enforce this regulation.`,
    );
  }
  if (gapAnalysis.uncoveredPredefined.length > 0) {
    hints.push(
      `${gapAnalysis.uncoveredPredefined.length} predefined detector(s) match '${dataCategory}' but are not attached to any relevant profile — these can be added without custom pattern development.`,
    );
  }
  if (gapAnalysis.reusableCustomEntries.length > 0) {
    hints.push(
      `${gapAnalysis.reusableCustomEntries.length} existing custom entry/entries reference '${dataCategory}' patterns and may be reusable in the new compliance profile.`,
    );
  }
  if (gapAnalysis.availableAttachmentPoints === 0) {
    hints.push(
      "No gateway HTTP rules found — a new HTTP inspection gateway rule must be created before any DLP profile can be enforced on outbound traffic.",
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ──────────────────────────────────────────────────────

export const dlpComplianceMappingHandler = async (
  rawParams: DlpComplianceMappingParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as DlpComplianceMappingParams;

  const [r1, r3, r4] = await Promise.allSettled([
    fetchDlpProfiles(ctx, params.account_id),
    fetchDlpEntries(ctx, params.account_id),
    fetchGatewayRules(ctx, params.account_id),
  ]);

  if (r1.status === "rejected") throw noDataError("DlpProfile", "DLP profiles fetch");
  if (r3.status === "rejected") throw noDataError("DlpEntry", "DLP entries fetch");

  const rawProfiles = r1.value.result ?? [];
  const rawEntries = r3.value.result ?? [];
  const rawGatewayRules = r4.status === "fulfilled" ? (r4.value.result ?? []) : [];
  const degraded: string[] = [];
  if (r4.status === "rejected") degraded.push("ZeroTrustGateway");

  if (rawProfiles.length === 0) throw noDataError("DlpProfile", "no profiles found");

  const firstProfile = rawProfiles[0];
  const enrichmentId = params.profile_id ?? (firstProfile ? firstProfile.id : "");
  let detailedProfile: DlpProfileDetail | null = null;
  try {
    const r2 = await fetchDlpProfileDetail(ctx, params.account_id, enrichmentId);
    detailedProfile = r2.result ?? null;
  } catch (_err: unknown) {
    // ENRICHMENT — degrade gracefully
  }

  const annotatedProfiles = annotateAndSortProfiles(rawProfiles, params.data_category);
  const enrichedProfiles = enrichProfiles(annotatedProfiles, detailedProfile);
  const entryLandscape = groupAndAnnotateEntries(rawEntries, params.data_category);
  const httpRules = filterHttpRules(rawGatewayRules);
  const gapAnalysis = computeGapAnalysis(enrichedProfiles, entryLandscape, httpRules);

  const allFlatEntries = [
    ...entryLandscape.predefined,
    ...entryLandscape.custom,
    ...entryLandscape.integration,
    ...entryLandscape.other,
  ];
  const maxEntries = getMaxResults("concise");
  const totalEntries = allFlatEntries.length;
  const shownEntries = allFlatEntries.slice(0, maxEntries);

  const profileRows: Record<string, string>[] = enrichedProfiles.map((p) => ({
    "Profile Name": p.name,
    "Type": p.type,
    "Entry Count": String(p.entries?.length ?? 0),
    "Relevant to Category": p.relevant ? "Yes" : "No",
    "Profile ID": p.id,
  }));
  const entryRows: Record<string, string>[] = shownEntries.map((e) => ({
    "Entry Name": e.name,
    "Type": e.type,
    "Relevant to Category": e.relevant ? "Yes" : "No",
    "Pattern Defined": e.pattern?.regex ? "Yes" : "No",
    "Entry ID": e.id,
  }));
  const gatewayRows: Record<string, string>[] = httpRules.map((r) => ({
    "Rule Name": r.name,
    "Action": r.action,
    "Enabled": r.enabled ? "Yes" : "No",
    "Precedence": String(r.precedence),
    "Rule ID": r.id,
  }));
  const gapLines = buildGapAnalysisList(gapAnalysis, params.data_category);

  const deadlineFragment = params.compliance_deadline
    ? ` (deadline: ${params.compliance_deadline})`
    : "";
  const contextLine =
    `Compliance mapping for '${params.data_category}' — ` +
    `${gapAnalysis.relevantProfileCount} relevant profiles, ` +
    `${rawEntries.length} detection entries across all types, ` +
    `${gapAnalysis.availableAttachmentPoints} gateway HTTP attachment points available` +
    `${deadlineFragment}`;

  const profileCsv = formatCSV(
    ["Profile Name", "Type", "Entry Count", "Relevant to Category", "Profile ID"],
    profileRows,
  );
  const entryCsv = formatCSV(
    ["Entry Name", "Type", "Relevant to Category", "Pattern Defined", "Entry ID"],
    entryRows,
  );
  const gatewayCsv = formatCSV(
    ["Rule Name", "Action", "Enabled", "Precedence", "Rule ID"],
    gatewayRows,
  );

  const rawContent = buildOutputContent(contextLine, profileCsv, entryCsv, gatewayCsv, gapLines);
  const budget = getTokenBudget("concise", ctx.env);
  const { content: trimmed, pagination } = enforceTokenBudget(
    rawContent, budget, totalEntries, shownEntries.length, 0,
  );

  const hints = buildHints(gapAnalysis, params.data_category, degraded);

  return { content: trimmed, hints, pagination };
};
