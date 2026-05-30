import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { CustomFieldSchemaCheckInput } from "./schema.js";
import type {
  CustomFieldSchemaCheckParams,
  ExistingField,
  ConflictCandidate,
  ServiceInfo,
  ServiceFieldValue,
  FieldSchemaSummary,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/pagerduty-output.js";
import { noDataError, validateRequiredString } from "../../adapter/pagerduty-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchCustomFields(ctx: ToolContext<PagerDutyClient>): Promise<{
  custom_fields: Array<{
    id: string;
    display_name: string;
    data_type: string;
    field_type: string;
    default_value: string | null;
    required: boolean;
  }>;
}> {
  return ctx.provider.get("/services/custom_fields", {});
}

async function fetchServices(
  ctx: ToolContext<PagerDutyClient>,
  params: { team_id?: string | null },
): Promise<{
  services: Array<{
    id: string;
    name: string;
    status: string;
    team?: { id: string; summary: string } | null;
  }>;
}> {
  const queryParams: Record<string, string> = {};
  if (params.team_id) queryParams["team_ids[]"] = params.team_id;
  return ctx.provider.get("/services", queryParams);
}

async function fetchServiceFieldValues(
  ctx: ToolContext<PagerDutyClient>,
  serviceId: string,
): Promise<{
  custom_fields: Array<{
    field: { id: string; display_name: string; data_type: string };
    value: string | null;
  }>;
}> {
  return ctx.provider.get(`/services/${serviceId}/custom_fields/values`, {});
}

// ─── Derive / Compute helpers ─────────────────────────────────────

function deriveConflictReason(
  fieldDataType: string,
  proposedDataType: string | null | undefined,
): string {
  if (proposedDataType && fieldDataType !== proposedDataType) {
    return "name_match_type_mismatch";
  }
  return "name_exact_match";
}

function computeSummary(
  existingFields: ExistingField[],
  conflictCandidates: ConflictCandidate[],
  services: ServiceInfo[],
  serviceFieldValues: ServiceFieldValue[],
  params: CustomFieldSchemaCheckParams,
): FieldSchemaSummary {
  return {
    totalExistingFields: existingFields.length,
    conflictCount: conflictCandidates.length,
    hasConflicts: conflictCandidates.length > 0,
    proposedFieldName: params.field_name,
    proposedDataType: params.data_type ?? "not specified",
    targetServiceId: params.service_id ?? null,
    targetServiceName: services.find((s) => s.id === params.service_id)?.name ?? null,
    serviceFieldCount: serviceFieldValues.length,
  };
}

function buildHints(summary: FieldSchemaSummary, degraded: string[]): string[] {
  const hints: string[] = [
    "ServiceCustomField data_type values: string, datetime, boolean, url, single_select, multi_select",
    "field_type values: single_value (all data types) or single_value_multi_select (only valid for single_select and multi_select data types)",
    "A field marked required=true will prevent service creation if no value is provided — plan default_value accordingly",
    "Display names are account-scoped: two fields cannot share the same display_name regardless of data_type",
  ];
  if (summary.conflictCount > 0) {
    hints.push(
      `${summary.conflictCount} field(s) with display_name '${summary.proposedFieldName}' already exist — reuse the existing field ID or choose a different display_name`,
    );
  }
  if (summary.conflictCount === 0) {
    hints.push(
      `No naming conflicts found — '${summary.proposedFieldName}' is available as a new field display_name`,
    );
  }
  if (summary.serviceFieldCount === 0 && summary.targetServiceId !== null) {
    hints.push(
      "Target service has no custom field values set — the new field will appear with null or default value after creation",
    );
  }
  if (summary.totalExistingFields > 20) {
    hints.push(
      `${summary.totalExistingFields} fields already defined — review the schema table to ensure the new field is not a semantic duplicate of an existing one`,
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

function buildSectionContent(
  conflictCandidates: ConflictCandidate[],
  shownFields: ExistingField[],
  serviceFieldValues: ServiceFieldValue[],
  summary: FieldSchemaSummary,
  params: CustomFieldSchemaCheckParams,
): string {
  const contextLine = `Schema check for '${summary.proposedFieldName}' — ${summary.totalExistingFields} existing fields, ${summary.conflictCount} naming conflict(s) detected`;

  const conflictHeaders = ["Field ID", "Display Name", "Data Type", "Field Type", "Required", "Conflict Reason"];
  const conflictRows: Record<string, string>[] = conflictCandidates.map((f) => ({
    "Field ID": f.id,
    "Display Name": f.display_name,
    "Data Type": f.data_type,
    "Field Type": f.field_type,
    "Required": String(f.required),
    "Conflict Reason": f.conflict_reason,
  }));

  const schemaHeaders = ["Field ID", "Display Name", "Data Type", "Field Type", "Required", "Default Value"];
  const schemaRows: Record<string, string>[] = shownFields.map((f) => ({
    "Field ID": f.id,
    "Display Name": f.display_name,
    "Data Type": f.data_type,
    "Field Type": f.field_type,
    "Required": String(f.required),
    "Default Value": f.default_value ?? "",
  }));

  const sections: string[] = [
    contextLine,
    "",
    "## Conflict Check Result",
    formatCSV(conflictHeaders, conflictRows),
    "",
    "## Existing Field Schema",
    formatCSV(schemaHeaders, schemaRows),
  ];

  if (params.service_id) {
    const visHeaders = ["Field ID", "Display Name", "Data Type", "Current Value"];
    const visRows: Record<string, string>[] = serviceFieldValues.map((v) => ({
      "Field ID": v.field_id,
      "Display Name": v.display_name,
      "Data Type": v.data_type,
      "Current Value": v.value ?? "",
    }));
    sections.push("", "## Target Service Field Visibility", formatCSV(visHeaders, visRows));
  }

  return sections.join("\n");
}

// ─── Handler ──────────────────────────────────────────────────────

export const customFieldSchemaCheckHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<PagerDutyClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as CustomFieldSchemaCheckParams;
  validateRequiredString(params.field_name, "field_name");

  // Step 1: Fetch c1 (CRITICAL) and c2 (ENRICHMENT) in parallel
  const [r1, r2] = await Promise.allSettled([
    fetchCustomFields(ctx),
    fetchServices(ctx, params),
  ]);

  if (r1.status === "rejected") {
    throw noDataError("ServiceCustomField", `schema check for '${params.field_name}'`);
  }

  // t1: Extract existing fields
  const existingFields: ExistingField[] = (r1.value.custom_fields ?? []).map((f) => ({
    id: f.id,
    display_name: f.display_name,
    data_type: f.data_type,
    field_type: f.field_type,
    default_value: f.default_value ?? null,
    required: f.required,
  }));

  // t3: Extract services with graceful degradation
  const degraded: string[] = [];
  const services: ServiceInfo[] = r2.status === "fulfilled"
    ? (r2.value.services ?? []).map((s) => ({
        id: s.id,
        name: s.name,
        status: s.status,
        team_id: s.team?.id ?? null,
        team_name: s.team?.summary ?? null,
      }))
    : [];
  if (r2.status === "rejected") degraded.push("Service");

  // Step 1b: Fetch c3 (OPTIONAL) — only when service_id is provided
  let serviceFieldValues: ServiceFieldValue[] = [];
  if (params.service_id) {
    const [r3] = await Promise.allSettled([fetchServiceFieldValues(ctx, params.service_id)]);
    serviceFieldValues = r3.status === "fulfilled"
      ? (r3.value.custom_fields ?? []).map((v) => ({
          field_id: v.field.id,
          display_name: v.field.display_name,
          data_type: v.field.data_type,
          value: v.value ?? null,
        }))
      : [];
  }

  // Step 2: t2 — Filter conflict candidates
  const conflictCandidates: ConflictCandidate[] = existingFields
    .filter((f) => f.display_name.toLowerCase() === params.field_name.toLowerCase())
    .map((f) => ({ ...f, conflict_reason: deriveConflictReason(f.data_type, params.data_type) }));

  // Step 2: t5 — Compute summary
  const summary = computeSummary(existingFields, conflictCandidates, services, serviceFieldValues, params);

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = existingFields.length;
  const shownFields = existingFields.slice(0, maxResults);

  const content = buildSectionContent(conflictCandidates, shownFields, serviceFieldValues, summary, params);
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shownFields.length, 0);

  // Step 4: Hints
  const hints = buildHints(summary, degraded);

  return { content: trimmed, hints, pagination };
};

void CustomFieldSchemaCheckInput;
