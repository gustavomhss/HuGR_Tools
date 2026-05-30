import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";
import { RfiScopingInput } from "./schema.js";
import type {
  RfiScopingParams,
  CloudforceOneEvent,
  CloudforceOneRfi,
  RequestType,
  PriorityLevel,
  RfiConstants,
  CoverageAnalysis,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";

void RfiScopingInput;

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchEvents(
  ctx: ToolContext<CloudflareClient>,
  params: RfiScopingParams,
): Promise<CloudflareResponse<CloudforceOneEvent[]>> {
  const queryParams: Record<string, string> = {
    per_page: String(params.page_size ?? 25),
  };
  return ctx.provider.get<CloudforceOneEvent[]>(
    `/accounts/${params.account_id}/cloudforce-one/events`,
    queryParams,
  );
}

async function fetchOpenRfis(
  ctx: ToolContext<CloudflareClient>,
  params: RfiScopingParams,
): Promise<CloudflareResponse<CloudforceOneRfi[]>> {
  return ctx.provider.post<CloudforceOneRfi[]>(
    `/accounts/${params.account_id}/cloudforce-one/requests`,
    { status: "open", per_page: params.page_size ?? 25 },
  );
}

async function fetchRequestTypes(
  ctx: ToolContext<CloudflareClient>,
  params: RfiScopingParams,
): Promise<CloudflareResponse<RequestType[]>> {
  return ctx.provider.get<RequestType[]>(
    `/accounts/${params.account_id}/cloudforce-one/requests/types`,
  );
}

async function fetchConstants(
  ctx: ToolContext<CloudflareClient>,
  params: RfiScopingParams,
): Promise<CloudflareResponse<RfiConstants>> {
  return ctx.provider.get<RfiConstants>(
    `/accounts/${params.account_id}/cloudforce-one/requests/constants`,
  );
}

// ─── Transform helpers ────────────────────────────────────────────

function filterEvents(events: CloudforceOneEvent[], threatActor: string): CloudforceOneEvent[] {
  const q = threatActor.toLowerCase();
  return events
    .filter(e =>
      e.name?.toLowerCase().includes(q) ||
      e.description?.toLowerCase().includes(q) ||
      e.attacker?.toLowerCase().includes(q),
    )
    .sort((a, b) => new Date(b.updated).getTime() - new Date(a.updated).getTime());
}

function filterRfis(rfis: CloudforceOneRfi[], threatActor: string): CloudforceOneRfi[] {
  const q = threatActor.toLowerCase();
  return rfis.filter(r =>
    r.title?.toLowerCase().includes(q) ||
    r.summary?.toLowerCase().includes(q),
  );
}

function computeCoverage(events: CloudforceOneEvent[]): CoverageAnalysis {
  const covered_categories = Array.from(
    new Set(events.map(e => e.category).filter(Boolean)),
  );
  return {
    covered_categories,
    gap_indicator: events.length === 0,
    event_count: events.length,
  };
}

// ─── Output helpers ───────────────────────────────────────────────

function buildEventsSection(events: CloudforceOneEvent[]): string {
  const header = "## Existing Cloudforce One Intelligence";
  if (events.length === 0) {
    return `${header}\n\nNo existing intelligence found for this threat actor.`;
  }
  const headers = ["Event Name", "Category", "Attacker", "Dataset ID", "Last Updated"];
  const rows: Record<string, string>[] = events.map(e => ({
    "Event Name": e.name || "(none)",
    "Category": e.category || "(none)",
    "Attacker": e.attacker || "(none)",
    "Dataset ID": e.dataset_id || "(none)",
    "Last Updated": e.updated,
  }));
  const csv = formatCSV(headers, rows);
  return `${header}\n\n${csv}`;
}

function buildRfiSection(rfis: CloudforceOneRfi[]): string {
  const header = "## Duplicate RFI Check";
  if (rfis.length === 0) {
    return `${header}\n\nNo open duplicate RFIs found for this threat actor.`;
  }
  const headers = ["RFI Title", "Status", "Priority", "Request Type", "Created"];
  const rows: Record<string, string>[] = rfis.map(r => ({
    "RFI Title": r.title || "(none)",
    "Status": r.status || "(none)",
    "Priority": r.priority || "(none)",
    "Request Type": r.request_type || "(none)",
    "Created": r.created,
  }));
  const csv = formatCSV(headers, rows);
  return `${header}\n\n${csv}`;
}

function buildCoverageSection(analysis: CoverageAnalysis): string {
  const cats = analysis.covered_categories.length > 0
    ? analysis.covered_categories.join(", ")
    : "(none)";
  const gap = analysis.gap_indicator ? "true (no coverage found)" : "false (existing coverage found)";
  return [
    "## Coverage & Intelligence Gaps",
    "",
    `Event Count: ${analysis.event_count}`,
    `Gap Indicator: ${gap}`,
    `Covered Categories: ${cats}`,
  ].join("\n");
}

function buildRequestTypesSection(types: RequestType[], levels: PriorityLevel[]): string {
  const header = "## Available Request Types & Priority Levels";
  const allRows: Record<string, string>[] = [
    ...types.map(t => ({ "Name": t.name || "(none)", "Description": t.description || "(none)" })),
    ...levels.map(l => ({ "Name": l.name || "(none)", "Description": l.description || "(none)" })),
  ];
  if (allRows.length === 0) {
    return `${header}\n\nRequest type and priority level data unavailable.`;
  }
  const headers = ["Name", "Description"];
  const csv = formatCSV(headers, allRows);
  return `${header}\n\n${csv}`;
}

// ─── Handler ──────────────────────────────────────────────────────

export const rfiScopingHandler = async (
  params: RfiScopingParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {

  // Step 1: Fetch data (Tier B — parallel with allSettled)
  const [r1, r2, r3, r4] = await Promise.allSettled([
    fetchEvents(ctx, params),
    fetchOpenRfis(ctx, params),
    fetchRequestTypes(ctx, params),
    fetchConstants(ctx, params),
  ]);

  // CRITICAL: re-throw failures
  if (r1.status === "rejected") throw r1.reason as Error;
  if (r2.status === "rejected") throw r2.reason as Error;

  // ENRICHMENT: degrade gracefully
  const enrichedTypes: RequestType[] = r3.status === "fulfilled" ? (r3.value.result ?? []) : [];
  const enrichedConstants: RfiConstants = r4.status === "fulfilled" ? (r4.value.result ?? {}) : {};
  const degraded: string[] = [];
  if (r3.status === "rejected") degraded.push("RequestTypes");
  if (r4.status === "rejected") degraded.push("Constants");

  // Step 2: Transform
  const allEvents = r1.value.result ?? [];
  const allRfis = r2.value.result ?? [];

  // t1: filter events client-side (case-insensitive), sort by updated DESC, take first 20
  const matchingEvents = filterEvents(allEvents, params.threat_actor).slice(0, 20);
  // t2: filter open RFIs for duplicates
  const duplicateRfis = filterRfis(allRfis, params.threat_actor);
  // t3: compute coverage analysis
  const coverageAnalysis = computeCoverage(matchingEvents);
  // t4: merge scoping package
  const priorityLevels: PriorityLevel[] = enrichedConstants.priority_levels ?? [];
  const scopingPackage = {
    prior_intelligence_count: matchingEvents.length,
    duplicate_count: duplicateRfis.length,
    is_duplicate: duplicateRfis.length > 0,
  };

  // Step 3: Format output
  const maxEvents = getMaxResults("concise");
  const total = matchingEvents.length;
  const shown = Math.min(total, maxEvents);
  const contextLine = `RFI scoping for threat actor '${params.threat_actor}': ${scopingPackage.prior_intelligence_count} existing intelligence events, ${scopingPackage.duplicate_count} potential duplicate open requests`;
  const section1 = buildEventsSection(matchingEvents.slice(0, maxEvents));
  const section2 = buildRfiSection(duplicateRfis);
  const section3 = buildCoverageSection(coverageAnalysis);
  const section4 = buildRequestTypesSection(enrichedTypes, priorityLevels);
  const content = [contextLine, section1, section2, section3, section4].join("\n\n");
  const budget = getTokenBudget("concise", ctx.env);
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, total, shown, 0,
  );

  // Step 4: Hints
  const hints: string[] = [
    "RFI status lifecycle: open → accepted → answered → closed (or declined)",
    `Submit the scoped RFI via POST /accounts/${params.account_id}/cloudforce-one/requests/new once gaps and request type are confirmed`,
  ];
  if (scopingPackage.prior_intelligence_count === 0) {
    hints.push(`No existing Cloudforce One coverage found for '${params.threat_actor}' — this is a new intelligence gap. State 'no prior Cloudforce One coverage' in the RFI submission context field.`);
  }
  if (scopingPackage.duplicate_count > 0) {
    hints.push(`${scopingPackage.duplicate_count} open RFI(s) may already cover '${params.threat_actor}'. Review the Duplicate RFI Check section before submitting to avoid duplicate analyst tasking.`);
  }
  if (scopingPackage.prior_intelligence_count > 0 && scopingPackage.duplicate_count === 0) {
    hints.push(`Existing intelligence was found with no open duplicates. Reference the event IDs from the Existing Intelligence section as prior coverage context in the new RFI submission.`);
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};
