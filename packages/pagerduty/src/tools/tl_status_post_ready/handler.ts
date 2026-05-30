import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { StatusPostReadyInput } from "./schema.js";
import type {
  StatusPostReadyParams,
  StatusPage,
  StatusPageService,
  BusinessService,
  IncidentSummary,
  ServiceImpactEntry,
} from "./types.js";
import { formatCSV } from "../../adapter/pagerduty-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/pagerduty-output.js";
import { noDataError, validateRequiredString } from "../../adapter/pagerduty-errors.js";

// ─── Internal types ───────────────────────────────────────────────

interface IncidentRaw {
  id: string;
  title: string;
  status: string;
  urgency: string;
  created_at: string;
  resolved_at: string | null;
  service: { id: string; summary: string };
  escalation_policy: { id: string; summary: string };
  teams: Array<{ id: string; summary: string }>;
}

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchStatusPages(ctx: ToolContext<PagerDutyClient>): Promise<{ status_pages: StatusPage[] }> {
  return ctx.provider.get<{ status_pages: StatusPage[] }>("/status_pages", {});
}

async function fetchStatusPageServices(
  ctx: ToolContext<PagerDutyClient>,
  pageId: string,
): Promise<{ services: StatusPageService[] }> {
  return ctx.provider.get<{ services: StatusPageService[] }>(
    `/status_pages/${pageId}/services`,
    {},
  );
}

async function fetchBusinessServices(
  ctx: ToolContext<PagerDutyClient>,
): Promise<{ business_services: BusinessService[] }> {
  return ctx.provider.get<{ business_services: BusinessService[] }>("/business_services", {});
}

async function fetchIncident(
  ctx: ToolContext<PagerDutyClient>,
  incidentId: string,
): Promise<{ incident: IncidentRaw }> {
  return ctx.provider.get<{ incident: IncidentRaw }>(`/incidents/${incidentId}`, {});
}

// ─── Transform helpers ────────────────────────────────────────────

function extractIncidentSummary(inc: IncidentRaw): IncidentSummary {
  return {
    id: inc.id,
    title: inc.title,
    status: inc.status,
    urgency: inc.urgency,
    created_at: inc.created_at,
    resolved_at: inc.resolved_at,
    service_id: inc.service.id,
    service_name: inc.service.summary,
    escalation_policy_name: inc.escalation_policy.summary,
    team_names: inc.teams.map((t) => t.summary),
  };
}

function buildServiceImpactMap(
  services: StatusPageService[],
  bizSvcs: BusinessService[],
): ServiceImpactEntry[] {
  return services.map((s) => {
    const match = bizSvcs.find(
      (m) =>
        m.name.toLowerCase().includes(s.name.toLowerCase()) ||
        s.name.toLowerCase().includes(m.name.toLowerCase()),
    );
    return {
      status_page_service_id: s.id,
      status_page_service_name: s.name,
      status_page_service_type: s.type,
      business_service_id: match?.id ?? null,
      business_service_name: match?.name ?? null,
      business_service_contact: match?.point_of_contact ?? null,
    };
  });
}

// ─── Format helpers ───────────────────────────────────────────────

function formatTargetPageSection(targetPage: StatusPage | StatusPage[]): string {
  if (Array.isArray(targetPage)) {
    const lines = targetPage.map((p) => `- ${p.id}: ${p.name} (${p.type})`);
    return `## Target Status Page\nAvailable pages (${targetPage.length}):\n${lines.join("\n")}`;
  }
  return [
    "## Target Status Page",
    `ID: ${targetPage.id}`,
    `Name: ${targetPage.name}`,
    `Type: ${targetPage.type}`,
    `Published: ${String(targetPage.published)}`,
    `URL: ${targetPage.url}`,
  ].join("\n");
}

function formatIncidentSection(summary: IncidentSummary): string {
  const teams = summary.team_names.length > 0 ? summary.team_names.join(", ") : "None";
  return [
    "## Incident Summary",
    `ID: ${summary.id}`,
    `Title: ${summary.title}`,
    `Status: ${summary.status}`,
    `Urgency: ${summary.urgency}`,
    `Created: ${summary.created_at}`,
    `Resolved: ${summary.resolved_at ?? "N/A"}`,
    `Service: ${summary.service_name} (${summary.service_id})`,
    `Policy: ${summary.escalation_policy_name}`,
    `Teams: ${teams}`,
  ].join("\n");
}

// ─── Handler ──────────────────────────────────────────────────────

export const statusPostReadyHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<PagerDutyClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as StatusPostReadyParams;
  validateRequiredString(params.incident_id, "incident_id");

  // ── Step 1: Fetch — phase 1 (parallel: c1, c3, c4) ──────────
  const [rPages, rBizSvcs, rIncident] = await Promise.allSettled([
    fetchStatusPages(ctx),
    fetchBusinessServices(ctx),
    fetchIncident(ctx, params.incident_id),
  ]);

  if (rPages.status === "rejected") throw noDataError("StatusPage", "status pages list");
  if (rIncident.status === "rejected") throw noDataError("Incident", `incident ${params.incident_id}`);

  const pagesResp = rPages.value;
  const bizSvcsResp = rBizSvcs.status === "fulfilled" ? rBizSvcs.value : { business_services: [] };
  const incidentResp = rIncident.value;

  const degraded: string[] = [];
  if (rBizSvcs.status === "rejected") degraded.push("BusinessService");

  if (pagesResp.status_pages.length === 0) throw noDataError("StatusPage", "no status pages available");

  // ── Step 1: Fetch — phase 2 (sequential: c2 depends on c1) ──
  const targetPageId = params.status_page_id ?? pagesResp.status_pages[0]!.id;
  const svcsResp = await fetchStatusPageServices(ctx, targetPageId);

  // ── Step 2: Transform ─────────────────────────────────────────
  // t1: FILTER — single page if id provided, else all pages for selection
  const targetPage: StatusPage | StatusPage[] = params.status_page_id
    ? (pagesResp.status_pages.find((p) => p.id === params.status_page_id) ??
       pagesResp.status_pages[0]!)
    : pagesResp.status_pages;

  // t2: EXTRACT — flat incident summary
  const incidentSummary = extractIncidentSummary(incidentResp.incident);

  // t3: JOIN — status page services × business services by name match
  const serviceImpactMap = buildServiceImpactMap(
    svcsResp.services,
    bizSvcsResp.business_services,
  );

  // t4: COMPUTE — assemble posting guidance
  const pagePublishedWarning = Array.isArray(targetPage) ? false : targetPage.published === false;
  const postingGuidance =
    params.mode === "initial_post"
      ? "Create post via POST /status_pages/{page_id}/posts — set title to incident title, initial status to investigating, select affected services from impacted_services list"
      : "Publish postmortem via POST /status_pages/{page_id}/posts/{post_id}/postmortem — confirm incident.resolved_at is set before publishing";

  // ── Step 3: Format output ─────────────────────────────────────
  const budget = getTokenBudget("detailed", ctx.env);
  const maxResults = getMaxResults("detailed");
  const total = serviceImpactMap.length;
  const shown = serviceImpactMap.slice(0, maxResults);

  const headers = ["Status Page Service", "Business Service Match", "Point of Contact", "Service Type"];
  const rows: Record<string, string>[] = shown.map((e) => ({
    "Status Page Service": e.status_page_service_name,
    "Business Service Match": e.business_service_name ?? "—",
    "Point of Contact": e.business_service_contact ?? "—",
    "Service Type": e.status_page_service_type,
  }));

  const contextLine = `Status post kit for incident ${params.incident_id} — mode: ${params.mode} — ${pagesResp.status_pages.length} status page(s) available`;
  const sections = [
    formatTargetPageSection(targetPage),
    formatIncidentSection(incidentSummary),
    `## Service Impact Map\n${shown.length > 0 ? formatCSV(headers, rows) : "(no services linked to this status page)"}`,
    `## Posting Guidance\n- ${postingGuidance}`,
  ];
  const content = `${contextLine}\n\n${sections.join("\n\n")}`;

  const { content: trimmed, pagination } = enforceTokenBudget(
    content,
    budget,
    total,
    shown.length,
    0,
  );

  // ── Step 4: Hints ─────────────────────────────────────────────
  const hints: string[] = [
    "Status page post statuses: investigating, identified, monitoring, resolved",
    "Postmortem can only be created after the incident post already exists on the status page via POST /status_pages/{id}/posts",
    "Use GET /status_pages/{id}/severities to retrieve available severity levels before creating a post",
  ];

  if (params.mode === "postmortem" && incidentSummary.status !== "resolved") {
    hints.push(
      `Incident ${params.incident_id} has status '${incidentSummary.status}' — postmortem is typically published after the incident is resolved`,
    );
  }
  if (serviceImpactMap.filter((s) => s.business_service_id !== null).length === 0) {
    hints.push(
      "No business service name matches found for status page services — verify that business service names align with status page service names",
    );
  }
  if (pagePublishedWarning && !Array.isArray(targetPage)) {
    hints.push(
      `Status page '${(targetPage as StatusPage).name}' is not currently published — posts will not be visible to external subscribers until the page is published`,
    );
  }
  if (!params.status_page_id) {
    hints.push(
      `${pagesResp.status_pages.length} status page(s) available — provide the status_page_id parameter to target a specific page and retrieve its linked services`,
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  // ── Step 5: Return ────────────────────────────────────────────
  return { content: trimmed, hints, pagination };
};

void StatusPostReadyInput;
