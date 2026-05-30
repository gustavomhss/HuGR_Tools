// ─── Imports ─────────────────────────────────────────────────────

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { SchemaHealthCheckInput } from "./schema.js";
import type {
  SchemaHealthCheckParams,
  IncidentTypeItem,
  TypeCustomField,
  GlobalCustomField,
  TemplateItem,
  IncidentItem,
  TypeWithFields,
  TypeWithAdoption,
  FieldAuditEntry,
  TemplateAuditEntry,
  TemplateGroup,
  AuditSummary,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/pagerduty-output.js";
import { noDataError, validateRequiredString } from "../../adapter/pagerduty-errors.js";

// ─── Date helpers ─────────────────────────────────────────────────

function resolveSince(since: string): string {
  if (since === "now-90d") {
    return new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
  }
  return since;
}

function resolveUntil(until: string): string {
  if (until === "now") {
    return new Date().toISOString();
  }
  return until;
}

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchIncidentTypes(
  ctx: ToolContext<PagerDutyClient>,
): Promise<{ incident_types: IncidentTypeItem[] }> {
  return ctx.provider.get<{ incident_types: IncidentTypeItem[] }>("/incidents/types");
}

async function fetchTypeCustomFields(
  ctx: ToolContext<PagerDutyClient>,
  typeId: string,
): Promise<TypeCustomField[]> {
  const response = await ctx.provider.get<{ custom_fields: TypeCustomField[] }>(
    `/incidents/types/${typeId}/custom_fields`,
  );
  return response.custom_fields ?? [];
}

async function fetchAllTypeCustomFields(
  ctx: ToolContext<PagerDutyClient>,
  typeIds: string[],
): Promise<Map<string, TypeCustomField[]>> {
  const fieldMap = new Map<string, TypeCustomField[]>();
  const batchSize = 5;
  for (let i = 0; i < typeIds.length; i += batchSize) {
    const batch = typeIds.slice(i, i + batchSize);
    const batchResults = await Promise.allSettled(
      batch.map((id) => fetchTypeCustomFields(ctx, id)),
    );
    batch.forEach((typeId, idx) => {
      const r = batchResults[idx];
      fieldMap.set(typeId, r?.status === "fulfilled" ? r.value : []);
    });
  }
  return fieldMap;
}

async function fetchGlobalCustomFields(ctx: ToolContext<PagerDutyClient>): Promise<GlobalCustomField[]> {
  const response = await ctx.provider.get<{ fields: GlobalCustomField[] }>(
    "/incidents/custom_fields",
  );
  return response.fields ?? [];
}

async function fetchTemplates(
  ctx: ToolContext<PagerDutyClient>,
  params: SchemaHealthCheckParams,
): Promise<TemplateItem[]> {
  const queryParams: Record<string, string> = {};
  if (params.template_type) queryParams["template_type"] = params.template_type;
  const response = await ctx.provider.get<{ templates: TemplateItem[] }>(
    "/templates",
    queryParams,
  );
  return response.templates ?? [];
}

async function fetchIncidents(
  ctx: ToolContext<PagerDutyClient>,
  params: SchemaHealthCheckParams,
): Promise<{ incidents: IncidentItem[]; total: number }> {
  const queryParams: Record<string, string> = {
    since: resolveSince(params.since),
    until: resolveUntil(params.until),
    limit: "100",
    "include[]": "incident_type",
  };
  return ctx.provider.get<{ incidents: IncidentItem[]; total: number }>(
    "/incidents",
    queryParams,
  );
}

// ─── Transform helpers ────────────────────────────────────────────

function joinTypesWithFields(
  types: IncidentTypeItem[],
  fieldsMap: Map<string, TypeCustomField[]>,
): TypeWithFields[] {
  return types.map((t) => {
    const type_fields = fieldsMap.get(t.id) ?? [];
    return { ...t, type_fields, type_field_count: type_fields.length };
  });
}

function computeFieldAuditReport(
  typesWithFields: TypeWithFields[],
  globalFields: GlobalCustomField[],
): FieldAuditEntry[] {
  const entries: FieldAuditEntry[] = globalFields.map((f) => {
    const assigned_to_types_count = typesWithFields.filter((t) =>
      t.type_fields.some((tf) => tf.id === f.id),
    ).length;
    return {
      field_id: f.id,
      display_name: f.display_name,
      data_type: f.data_type,
      field_type: f.field_type,
      required: f.required,
      default_value: f.default_value,
      description: f.description,
      assigned_to_types_count,
      is_orphan: assigned_to_types_count === 0,
    };
  });
  return entries.sort((a, b) => {
    if (a.is_orphan !== b.is_orphan) return a.is_orphan ? -1 : 1;
    return a.display_name.localeCompare(b.display_name);
  });
}

function computeTemplateAuditReport(templates: TemplateItem[]): TemplateGroup[] {
  const groupMap = new Map<string, TemplateItem[]>();
  for (const t of templates) {
    const group = groupMap.get(t.template_type) ?? [];
    group.push(t);
    groupMap.set(t.template_type, group);
  }
  return Array.from(groupMap.entries())
    .map(([template_type, items]) => {
      const nameCounts = new Map<string, number>();
      for (const t of items) {
        const key = t.name.toLowerCase();
        nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1);
      }
      const sorted = [...items].sort((a, b) => a.created_at.localeCompare(b.created_at));
      const enriched: TemplateAuditEntry[] = sorted.map((t) => ({
        ...t,
        duplicate_name_within_type: (nameCounts.get(t.name.toLowerCase()) ?? 0) > 1,
      }));
      return { template_type, count: items.length, templates: enriched };
    })
    .sort((a, b) => b.count - a.count);
}

function enrichTypesWithAdoption(
  types: TypeWithFields[],
  incidents: IncidentItem[],
  adoptionAvailable: boolean,
): TypeWithAdoption[] {
  if (!adoptionAvailable) {
    return types.map((t) => ({ ...t, adoption_count: null, adoption_rate_pct: null }));
  }
  const total = incidents.length;
  return types.map((t) => {
    const adoption_count = incidents.filter((i) => i.incident_type?.id === t.id).length;
    const adoption_rate_pct = total > 0 ? ((adoption_count / total) * 100).toFixed(1) : "0.0";
    return { ...t, adoption_count, adoption_rate_pct };
  });
}

// ─── Format helpers ───────────────────────────────────────────────

function formatKvSummary(s: AuditSummary): string {
  return [
    `Total Incident Types: ${s.total_types}`,
    `Total Global Fields: ${s.total_global_fields}`,
    `Total Templates: ${s.total_templates}`,
    `Orphan Field Count: ${s.orphan_field_count}`,
    `Zero Adoption Type Count: ${s.zero_adoption_type_count}`,
    `Duplicate Template Name Count: ${s.duplicate_template_name_count}`,
    `Adoption Stats Available: ${s.adoptionStatsAvailable}`,
  ].join("\n");
}

function buildTypesTable(types: TypeWithAdoption[]): string {
  const headers = [
    "ID", "Name", "Display Name", "Parent Type",
    "Field Count", "Adoption Count", "Adoption Rate %", "Created At",
  ];
  const rows: Record<string, string>[] = types.map((t) => ({
    "ID": t.id,
    "Name": t.name,
    "Display Name": t.display_name,
    "Parent Type": t.parent_type ?? "",
    "Field Count": String(t.type_field_count),
    "Adoption Count": t.adoption_count !== null ? String(t.adoption_count) : "N/A",
    "Adoption Rate %": t.adoption_rate_pct !== null ? t.adoption_rate_pct : "N/A",
    "Created At": t.created_at,
  }));
  return formatCSV(headers, rows);
}

function buildFieldsTable(fields: FieldAuditEntry[]): string {
  const headers = [
    "ID", "Display Name", "Data Type", "Field Type",
    "Required", "Assigned To Types Count", "Orphan",
  ];
  const rows: Record<string, string>[] = fields.map((f) => ({
    "ID": f.field_id,
    "Display Name": f.display_name,
    "Data Type": f.data_type,
    "Field Type": f.field_type,
    "Required": String(f.required),
    "Assigned To Types Count": String(f.assigned_to_types_count),
    "Orphan": String(f.is_orphan),
  }));
  return formatCSV(headers, rows);
}

function buildTemplatesTable(groups: TemplateGroup[]): string {
  const headers = [
    "Template Type", "Template Name", "ID",
    "Duplicate Name Flag", "Created At", "Updated At",
  ];
  const rows: Record<string, string>[] = groups.flatMap((g) =>
    g.templates.map((t) => ({
      "Template Type": g.template_type,
      "Template Name": t.name,
      "ID": t.id,
      "Duplicate Name Flag": String(t.duplicate_name_within_type),
      "Created At": t.created_at,
      "Updated At": t.updated_at,
    })),
  );
  return formatCSV(headers, rows);
}

// ─── Handler ──────────────────────────────────────────────────────

export const schemaHealthCheckHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<PagerDutyClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as SchemaHealthCheckParams;
  validateRequiredString(params.audit_mode, "audit_mode");

  // Step 1: Fetch c1 (CRITICAL — serial, must succeed)
  const typesResponse = await fetchIncidentTypes(ctx);
  let incidentTypes = typesResponse.incident_types ?? [];
  if (params.incident_type_id) {
    incidentTypes = incidentTypes.filter(
      (t) => t.id === params.incident_type_id || t.name === params.incident_type_id,
    );
  }
  if (incidentTypes.length === 0 && params.audit_mode !== "TEMPLATE_AUDIT") {
    throw noDataError("IncidentType", `${params.audit_mode} audit`);
  }

  // Step 2: Parallel fetch (c2 fan-out, c3, c4, c5)
  const typeIds = incidentTypes.map((t) => t.id);
  const [typeFieldsResult, globalFieldsResult, templatesResult, incidentsResult] =
    await Promise.allSettled([
      fetchAllTypeCustomFields(ctx, typeIds),
      fetchGlobalCustomFields(ctx),
      fetchTemplates(ctx, params),
      fetchIncidents(ctx, params),
    ]);

  const typeFieldsMap =
    typeFieldsResult.status === "fulfilled"
      ? typeFieldsResult.value
      : new Map<string, TypeCustomField[]>();
  const globalFields = globalFieldsResult.status === "fulfilled" ? globalFieldsResult.value : [];
  const templates = templatesResult.status === "fulfilled" ? templatesResult.value : [];
  const adoptionAvailable = incidentsResult.status === "fulfilled";
  const incidents = adoptionAvailable ? (incidentsResult.value.incidents ?? []) : [];

  // Step 3: Transform (t2 → t5 → t3, t4, t6)
  const typesWithFields = joinTypesWithFields(incidentTypes, typeFieldsMap);
  const typesWithAdoption = enrichTypesWithAdoption(typesWithFields, incidents, adoptionAvailable);
  const fieldAuditReport = computeFieldAuditReport(typesWithFields, globalFields);
  const templateAuditReport = computeTemplateAuditReport(templates);

  const allTemplateEntries = templateAuditReport.flatMap((g) => g.templates);
  const summary: AuditSummary = {
    total_types: typesWithAdoption.length,
    total_global_fields: globalFields.length,
    total_templates: templates.length,
    orphan_field_count: fieldAuditReport.filter((f) => f.is_orphan).length,
    zero_adoption_type_count: typesWithAdoption.filter((t) => t.adoption_count === 0).length,
    duplicate_template_name_count: allTemplateEntries.filter((t) => t.duplicate_name_within_type).length,
    adoptionStatsAvailable: adoptionAvailable,
  };

  // Step 4: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const contextLine = `Schema health check — mode: ${params.audit_mode} | ${summary.total_types} types, ${summary.total_global_fields} global fields, ${summary.total_templates} templates`;
  const summarySection = `## Audit Summary\n${formatKvSummary(summary)}`;
  const shownTypes = typesWithAdoption.slice(0, maxResults);
  const shownFields = fieldAuditReport.slice(0, maxResults);
  const typesSection = shownTypes.length > 0 ? `\n\n## Incident Types\n${buildTypesTable(shownTypes)}` : "";
  const fieldsSection = shownFields.length > 0 ? `\n\n## Global Custom Fields\n${buildFieldsTable(shownFields)}` : "";
  const templatesSection = templateAuditReport.length > 0 ? `\n\n## Templates by Type\n${buildTemplatesTable(templateAuditReport)}` : "";

  const totalItems = typesWithAdoption.length + fieldAuditReport.length + templates.length;
  const shownItems = shownTypes.length + shownFields.length + templates.length;
  const content = `${contextLine}\n\n${summarySection}${typesSection}${fieldsSection}${templatesSection}`;
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, totalItems, shownItems, 0);

  // Step 5: Hints
  const hints: string[] = [
    "IncidentType parent_type field indicates inheritance hierarchy; child types inherit parent type field definitions.",
    "Fields listed at GET /incidents/custom_fields are global fields visible on all incident types; type-specific fields are managed separately at GET /incidents/types/{id}/custom_fields.",
    "Template EXECUTE capability (POST /templates/{id}/render) is available in the API for validating template output with runtime context — not invoked by this tool but available for follow-up spot-checks.",
    "Adoption rate uses the since/until window (default: last 90 days); adjust these parameters to change the measurement period.",
  ];
  if (summary.orphan_field_count > 0) {
    hints.push(`${summary.orphan_field_count} global custom field(s) have no type-specific assignment — they appear on all incident types regardless of relevance. Review for removal or scoped assignment.`);
  }
  if (summary.zero_adoption_type_count > 0) {
    hints.push(`${summary.zero_adoption_type_count} incident type(s) had zero incidents in the audit window — consider retiring or consolidating unused types.`);
  }
  if (summary.duplicate_template_name_count > 0) {
    hints.push(`${summary.duplicate_template_name_count} template(s) share a duplicate name within the same template_type group — review for standardization and merge or rename.`);
  }
  if (incidentTypes.length === 0) {
    hints.push("No incident types found. The account may rely solely on the default incident type, or incident types have not yet been configured.");
  }
  if (!adoptionAvailable) {
    hints.push("Incident adoption statistics are unavailable — the Incident LIST call failed. Type and field audit data is still complete.");
  }

  return { content: trimmed, hints, pagination };
};

void SchemaHealthCheckInput;
