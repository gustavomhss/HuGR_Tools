import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { IncidentContextInput } from "./schema.js";
import type {
  IncidentContextParams,
  IncidentEnriched,
  ChangeEventItem,
  LogEntryItem,
  CustomFieldItem,
  TemplateItem,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/pagerduty-output.js";
import { noDataError, validateRequiredString } from "../../adapter/pagerduty-errors.js";

// ─── Internal API shapes ──────────────────────────────────────────

interface RawIncident {
  id: string;
  title: string;
  status: string;
  urgency: string;
  incident_number: number;
  created_at: string;
  last_status_change_at: string;
  service: { id: string; name: string; type: string };
  escalation_policy: { id: string; name: string };
  assigned_to: Array<{ at: string; assignee: { id: string; name: string } }>;
  teams: Array<{ id: string; name: string }>;
  priority: { id: string; name: string } | null;
  acknowledgements: Array<{ at: string; acknowledger: { id: string; name: string } }>;
}

interface RawService {
  id: string;
  name: string;
  status: string;
  description: string;
  escalation_policy: { id: string; name: string };
  teams: Array<{ id: string; name: string }>;
}

interface RawChangeEvent {
  id: string;
  summary: string;
  type: string;
  source: string;
  timestamp: string;
  integration: Array<{ service: { id: string; name: string } }>;
}

interface RawLogEntry {
  id: string;
  type: string;
  summary: string;
  created_at: string;
  agent: { id: string; name: string } | null;
  channel: { type: string; summary: string };
}

interface RawCustomField {
  id: string;
  name: string;
  display_name: string;
  value: unknown;
  datatype: string;
}

interface RawTemplate {
  id: string;
  name: string;
  description: string;
  templated_type: string;
}

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchIncident(
  ctx: ToolContext<PagerDutyClient>,
  incidentId: string,
): Promise<{ incident: RawIncident }> {
  return ctx.provider.get<{ incident: RawIncident }>(`/incidents/${incidentId}`, {});
}

async function fetchService(
  ctx: ToolContext<PagerDutyClient>,
  serviceId: string,
): Promise<{ service: RawService }> {
  return ctx.provider.get<{ service: RawService }>(`/services/${serviceId}`, {});
}

async function fetchChangeEvents(
  ctx: ToolContext<PagerDutyClient>,
  params: IncidentContextParams,
): Promise<{ change_events: RawChangeEvent[] }> {
  return ctx.provider.get<{ change_events: RawChangeEvent[] }>(
    `/incidents/${params.incident_id}/related_change_events`,
    { limit: String(params.change_event_limit ?? 10) },
  );
}

async function fetchLogEntries(
  ctx: ToolContext<PagerDutyClient>,
  params: IncidentContextParams,
): Promise<{ log_entries: RawLogEntry[] }> {
  return ctx.provider.get<{ log_entries: RawLogEntry[] }>(
    `/incidents/${params.incident_id}/log_entries`,
    { limit: String(params.log_entry_limit ?? 50) },
  );
}

async function fetchCustomFields(
  ctx: ToolContext<PagerDutyClient>,
  params: IncidentContextParams,
): Promise<{ custom_fields: RawCustomField[] }> {
  return ctx.provider.get<{ custom_fields: RawCustomField[] }>(
    `/incidents/${params.incident_id}/custom_fields/values`,
    {},
  );
}

async function fetchTemplates(ctx: ToolContext<PagerDutyClient>): Promise<{ templates: RawTemplate[] }> {
  return ctx.provider.get<{ templates: RawTemplate[] }>(`/templates`, {});
}

// ─── Transform helpers ────────────────────────────────────────────

function deriveIncidentEnriched(inc: RawIncident, service: RawService | null): IncidentEnriched {
  return {
    id: inc.id,
    title: inc.title,
    status: inc.status,
    urgency: inc.urgency,
    incident_number: inc.incident_number,
    created_at: inc.created_at,
    last_status_change_at: inc.last_status_change_at,
    service_id: inc.service.id,
    service_name: inc.service.name,
    escalation_policy_name: inc.escalation_policy.name,
    assigned_to: inc.assigned_to.map((a) => a.assignee.name).join(", ") || "unassigned",
    teams: inc.teams.map((t) => t.name).join(", ") || "none",
    priority_name: inc.priority?.name ?? null,
    first_acknowledger: inc.acknowledgements[0]?.acknowledger.name ?? null,
    first_ack_at: inc.acknowledgements[0]?.at ?? null,
    service_status: service?.status ?? null,
    service_description: service?.description ?? null,
    service_teams: service ? (service.teams.map((t) => t.name).join(", ") || "none") : null,
  };
}

function deriveChangeEventItems(events: RawChangeEvent[], limit: number): ChangeEventItem[] {
  return [...events]
    .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
    .slice(0, limit)
    .map((ce) => ({
      id: ce.id,
      summary: ce.summary,
      type: ce.type,
      timestamp: ce.timestamp,
      service_name: ce.integration[0]?.service?.name ?? "unknown",
    }));
}

function deriveLogEntryItems(entries: RawLogEntry[], mode: string): LogEntryItem[] {
  if (mode === "STATUS_UPDATE") return [];
  const sorted = [...entries].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const filtered = mode === "TRIAGE" ? sorted.filter((e) => e.type !== "notify_log_entry") : sorted;
  return filtered.map((le) => ({
    id: le.id,
    type: le.type,
    summary: le.summary,
    created_at: le.created_at,
    agent_name: le.agent?.name ?? "System",
    channel_type: le.channel.type,
  }));
}

function deriveCustomFieldItems(fields: RawCustomField[]): CustomFieldItem[] {
  return fields
    .filter((cf) => cf.value !== null && cf.value !== undefined)
    .map((cf) => ({
      name: cf.display_name || cf.name,
      value: String(cf.value),
      datatype: cf.datatype,
    }));
}

function deriveTemplateItems(templates: RawTemplate[], mode: string): TemplateItem[] {
  if (mode !== "STATUS_UPDATE") return [];
  return templates.filter((t) => t.templated_type === "status_update");
}

// ─── Format helpers ───────────────────────────────────────────────

function formatIncidentSummary(e: IncidentEnriched): string {
  const ackLine = e.first_acknowledger
    ? `First Acknowledged By: ${e.first_acknowledger} at ${e.first_ack_at ?? ""}`
    : "First Acknowledged By: none";
  return [
    "## Incident Summary",
    `Incident ID: ${e.id}`,
    `Number: #${e.incident_number}`,
    `Title: ${e.title}`,
    `Status: ${e.status}`,
    `Urgency: ${e.urgency}`,
    `Priority: ${e.priority_name ?? "none"}`,
    `Created At: ${e.created_at}`,
    `Last Changed: ${e.last_status_change_at}`,
    `Assigned To: ${e.assigned_to}`,
    `Teams: ${e.teams}`,
    `Escalation Policy: ${e.escalation_policy_name}`,
    ackLine,
  ].join("\n");
}

function formatServiceDetails(e: IncidentEnriched): string {
  return [
    "## Service Details",
    `Service Name: ${e.service_name}`,
    `Service Status: ${e.service_status ?? "unavailable"}`,
    `Service Description: ${e.service_description ?? "unavailable"}`,
    `Service Teams: ${e.service_teams ?? "unavailable"}`,
  ].join("\n");
}

function formatChangeEventsSection(events: ChangeEventItem[]): string {
  if (events.length === 0) return "## Related Change Events\nNo change events found.";
  const headers = ["Timestamp", "Summary", "Type", "Service"];
  const rows: Record<string, string>[] = events.map((ce) => ({
    "Timestamp": ce.timestamp,
    "Summary": ce.summary,
    "Type": ce.type,
    "Service": ce.service_name,
  }));
  return `## Related Change Events\n${formatCSV(headers, rows)}`;
}

function formatTimelineSection(entries: LogEntryItem[]): string {
  if (entries.length === 0) return "## Incident Timeline\nNo log entries found.";
  const lines = entries.map(
    (le) =>
      `[${le.created_at}] ${le.type} — ${le.summary} (by ${le.agent_name}, via ${le.channel_type})`,
  );
  return `## Incident Timeline\n${lines.join("\n")}`;
}

function formatCustomFieldsSection(fields: CustomFieldItem[]): string {
  if (fields.length === 0) return "## Custom Field Values\nNo custom fields found.";
  const headers = ["Field", "Value", "Type"];
  const rows: Record<string, string>[] = fields.map((cf) => ({
    "Field": cf.name,
    "Value": cf.value,
    "Type": cf.datatype,
  }));
  return `## Custom Field Values\n${formatCSV(headers, rows)}`;
}

function formatTemplatesSection(templates: TemplateItem[]): string {
  if (templates.length === 0) return "## Status Update Templates\nNo status update templates found.";
  return `## Status Update Templates\n${templates.map((t) => `- ${t.name}: ${t.description}`).join("\n")}`;
}

function buildSections(
  mode: string,
  enriched: IncidentEnriched,
  changeEvents: ChangeEventItem[],
  logEntries: LogEntryItem[],
  customFields: CustomFieldItem[],
  templates: TemplateItem[],
): string {
  const parts: string[] = [formatIncidentSummary(enriched), formatServiceDetails(enriched)];
  if (mode === "TRIAGE") {
    parts.push(formatChangeEventsSection(changeEvents));
    parts.push(formatCustomFieldsSection(customFields));
  } else if (mode === "STATUS_UPDATE") {
    parts.push(formatCustomFieldsSection(customFields));
    parts.push(formatTemplatesSection(templates));
  } else {
    parts.push(formatChangeEventsSection(changeEvents));
    parts.push(formatTimelineSection(logEntries));
    parts.push(formatCustomFieldsSection(customFields));
  }
  return parts.join("\n\n");
}

// ─── Handler ──────────────────────────────────────────────────────

export const incidentContextHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<PagerDutyClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as IncidentContextParams;
  validateRequiredString(params.incident_id, "incident_id");
  const mode = params.mode ?? "TRIAGE";

  // Step 1: Fetch c1 (CRITICAL — sequential)
  const incidentResp = await fetchIncident(ctx, params.incident_id);
  const inc = incidentResp.incident;
  if (!inc) throw noDataError("Incident", params.incident_id);

  // Step 1b: Fetch c2–c6 in parallel (Promise.allSettled)
  const [r2, r3, r4, r5, r6] = await Promise.allSettled([
    fetchService(ctx, inc.service.id),
    fetchChangeEvents(ctx, params),
    fetchLogEntries(ctx, params),
    fetchCustomFields(ctx, params),
    fetchTemplates(ctx),
  ]);

  const degraded: string[] = [];
  const serviceResp = r2.status === "fulfilled" ? r2.value : null;
  const ceResp = r3.status === "fulfilled" ? r3.value : null;
  const leResp = r4.status === "fulfilled" ? r4.value : null;
  const cfResp = r5.status === "fulfilled" ? r5.value : null;
  const tplResp = r6.status === "fulfilled" ? r6.value : null;
  if (r2.status === "rejected") degraded.push("Service");
  if (r3.status === "rejected") degraded.push("ChangeEvents");
  if (r4.status === "rejected") degraded.push("LogEntries");
  if (r5.status === "rejected") degraded.push("CustomFields");
  if (r6.status === "rejected") degraded.push("Templates");

  // Step 2: Transform (t1–t7)
  const enriched = deriveIncidentEnriched(inc, serviceResp?.service ?? null);
  const changeEventItems = deriveChangeEventItems(
    ceResp?.change_events ?? [],
    params.change_event_limit ?? 10,
  );
  const logEntryItems = deriveLogEntryItems(leResp?.log_entries ?? [], mode);
  const customFieldItems = deriveCustomFieldItems(cfResp?.custom_fields ?? []);
  const templateItems = deriveTemplateItems(tplResp?.templates ?? [], mode);

  // t7: Assemble context per mode
  const assembledCE = mode === "STATUS_UPDATE" ? [] : changeEventItems.slice(0, 10);
  const assembledLE = mode === "POST_MORTEM" ? logEntryItems : [];
  const assembledTpl = mode === "STATUS_UPDATE" ? templateItems : [];
  const changeEventCount = assembledCE.length;
  const logEntryCount = assembledLE.length;

  // Step 3: Format output
  const budget = getTokenBudget("detailed", ctx.env);
  const maxResults = getMaxResults("detailed");
  const contextLine = [
    `Incident ${params.incident_id}`,
    `Mode: ${mode}`,
    `Status: ${enriched.status}`,
    `${changeEventCount} change events, ${logEntryCount} log entries`,
  ].join(" | ");
  const body = buildSections(mode, enriched, assembledCE, assembledLE, customFieldItems, assembledTpl);
  const content = `${contextLine}\n\n${body}`;
  const total =
    changeEventItems.length + logEntryItems.length + customFieldItems.length + templateItems.length;
  const shown = Math.min(
    assembledCE.length + assembledLE.length + customFieldItems.length + assembledTpl.length,
    maxResults,
  );
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shown, 0);

  // Step 4: Hints
  const hints: string[] = [
    "Incident status values: triggered (no responder), acknowledged (responder claimed), resolved (incident closed).",
    "Log entry types include: notify_log_entry, escalate_log_entry, acknowledge_log_entry, resolve_log_entry, assign_log_entry, annotate_log_entry.",
    "Change events in related_change_events are correlated by ML proximity scoring based on service association and time proximity to incident creation.",
    "Custom field values endpoint (/incidents/{id}/custom_fields/values) requires the X-Early-Access header if the account has custom fields in early access.",
  ];
  if (enriched.status === "triggered")
    hints.push("Incident is unacknowledged — no responder has claimed ownership yet. Consider escalating immediately.");
  if (changeEventCount > 0)
    hints.push(`${changeEventCount} change events correlated to this incident — investigate as potential root cause before other hypotheses.`);
  if (mode === "STATUS_UPDATE" && templateItems.length === 0)
    hints.push("No status_update templates found — draft the status update message manually.");
  if (enriched.urgency === "high")
    hints.push("High urgency incident — follow P1 response protocol; engage incident commander immediately.");
  if (enriched.service_status === null)
    hints.push("Service details unavailable — the associated service may have been deleted or access is restricted.");
  if (degraded.length > 0)
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable.`);

  return { content: trimmed, hints, pagination };
};

void IncidentContextInput;
