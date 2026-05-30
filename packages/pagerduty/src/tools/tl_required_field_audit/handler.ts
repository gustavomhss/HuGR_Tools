import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { RequiredFieldAuditInput } from "./schema.js";
import type {
  RequiredFieldAuditParams,
  CustomField,
  CustomFieldsResponse,
  ServiceData,
  ServicesResponse,
  Team,
  TeamsResponse,
  ServiceFieldValue,
  ServiceFieldValuesResponse,
  ExtractedService,
  Violation,
  EnrichedViolation,
  ViolationGroup,
} from "./types.js";
import {
  formatCSV,
  enforceTokenBudget,
  getTokenBudget,
  getMaxResults,
} from "../../adapter/pagerduty-output.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchCustomFields(ctx: ToolContext<PagerDutyClient>): Promise<CustomFieldsResponse> {
  return ctx.provider.get<CustomFieldsResponse>("/services/custom_fields");
}

async function fetchServices(
  ctx: ToolContext<PagerDutyClient>,
  params: RequiredFieldAuditParams,
): Promise<ServicesResponse> {
  const queryParams: Record<string, string> = { limit: "100" };
  if (params.team_id) queryParams["team_ids[]"] = params.team_id;
  if (params.query) queryParams["query"] = params.query;
  return ctx.provider.get<ServicesResponse>("/services", queryParams);
}

async function fetchTeams(ctx: ToolContext<PagerDutyClient>): Promise<TeamsResponse> {
  return ctx.provider.get<TeamsResponse>("/teams", { limit: "100" });
}

async function fetchServiceFieldValues(
  ctx: ToolContext<PagerDutyClient>,
  serviceId: string,
): Promise<ServiceFieldValuesResponse> {
  return ctx.provider.get<ServiceFieldValuesResponse>(
    `/services/${serviceId}/custom_fields/values`,
  );
}

// ─── Transform helpers ───────────────────────────────────────────

function extractServices(rawServices: ServiceData[]): ExtractedService[] {
  return rawServices.map((s) => ({
    id: s.id,
    name: s.name,
    team_id: s.teams[0]?.id ?? null,
  }));
}

function buildTeamMap(teams: Team[]): Record<string, string> {
  const map: Record<string, string> = {};
  for (const team of teams) {
    map[team.id] = team.name;
  }
  return map;
}

async function fetchAllServiceFieldValues(
  ctx: ToolContext<PagerDutyClient>,
  services: ExtractedService[],
): Promise<Record<string, ServiceFieldValue[]>> {
  const result: Record<string, ServiceFieldValue[]> = {};
  for (const service of services) {
    try {
      const resp = await fetchServiceFieldValues(ctx, service.id);
      result[service.id] = resp.custom_fields;
    } catch {
      result[service.id] = [];
    }
  }
  return result;
}

function computeViolations(
  requiredFields: CustomField[],
  services: ExtractedService[],
  serviceFieldsMap: Record<string, ServiceFieldValue[]>,
): Violation[] {
  const violations: Violation[] = [];
  for (const service of services) {
    const sFields = serviceFieldsMap[service.id] ?? [];
    const sFieldValues: Record<string, string | null> = {};
    for (const f of sFields) {
      sFieldValues[f.id] = f.value;
    }
    for (const rf of requiredFields) {
      const val = sFieldValues[rf.id];
      if (val === null || val === undefined || val === "") {
        violations.push({
          service_id: service.id,
          service_name: service.name,
          team_id: service.team_id,
          field_id: rf.id,
          field_display_name: rf.display_name,
        });
      }
    }
  }
  return violations;
}

function enrichViolations(
  violations: Violation[],
  teamMap: Record<string, string>,
): EnrichedViolation[] {
  return violations.map((v) => ({
    ...v,
    team_name:
      (v.team_id ? teamMap[v.team_id] : undefined) ?? v.team_id ?? "Unassigned",
  }));
}

function groupViolations(enriched: EnrichedViolation[]): ViolationGroup[] {
  const groups: Record<string, ViolationGroup> = {};
  for (const v of enriched) {
    if (!groups[v.team_name]) {
      groups[v.team_name] = { team_name: v.team_name, violations: [] };
    }
    groups[v.team_name]!.violations.push({
      service_id: v.service_id,
      service_name: v.service_name,
      field_display_name: v.field_display_name,
    });
  }
  const sorted = Object.values(groups).sort((a, b) =>
    a.team_name.localeCompare(b.team_name),
  );
  for (const group of sorted) {
    group.violations.sort((a, b) => {
      const cmp = a.service_name.localeCompare(b.service_name);
      return cmp !== 0 ? cmp : a.field_display_name.localeCompare(b.field_display_name);
    });
  }
  return sorted;
}

function buildViolationRows(groups: ViolationGroup[]): Record<string, string>[] {
  const rows: Record<string, string>[] = [];
  for (const group of groups) {
    for (const v of group.violations) {
      rows.push({
        "Team": group.team_name,
        "Service": v.service_name,
        "Service ID": v.service_id,
        "Missing Field": v.field_display_name,
      });
    }
  }
  return rows;
}

// ─── Handler ─────────────────────────────────────────────────────

export const requiredFieldAuditHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<PagerDutyClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as RequiredFieldAuditParams;

  // Step 1: Fetch c1, c2, c3 in parallel
  const [fieldsResult, servicesResult, teamsResult] = await Promise.allSettled([
    fetchCustomFields(ctx),
    fetchServices(ctx, params),
    fetchTeams(ctx),
  ]);

  if (fieldsResult.status === "rejected") throw fieldsResult.reason;
  if (servicesResult.status === "rejected") throw servicesResult.reason;

  const customFieldsResp = fieldsResult.value;
  const servicesResp = servicesResult.value;
  const degraded: string[] = [];
  const teamsResp =
    teamsResult.status === "fulfilled"
      ? teamsResult.value
      : { teams: [] as Team[] };
  if (teamsResult.status === "rejected") degraded.push("Teams");

  // t1: filter required fields
  const requiredFields = customFieldsResp.custom_fields.filter((f) => f.required);

  // t2: extract services
  const services = extractServices(servicesResp.services);

  // t3: build team_map
  const teamMap = buildTeamMap(teamsResp.teams);

  // c4: fetch per-service field values (sequential O(N))
  const serviceFieldsMap = await fetchAllServiceFieldValues(ctx, services);

  // t4: compute violations
  const violations = computeViolations(requiredFields, services, serviceFieldsMap);

  // t5, t6: enrich and group
  const enriched = enrichViolations(violations, teamMap);
  const grouped = groupViolations(enriched);

  // Step 3: Format output
  const serviceCount = services.length;
  const teamCount = Object.keys(teamMap).length;
  const violationCount = violations.length;
  const affectedServiceCount = new Set(violations.map((v) => v.service_id)).size;

  const contextLine = `Audited ${serviceCount} services across ${teamCount} teams — ${violationCount} required field violation(s) found`;
  const summaryKV = [
    `Services Audited: ${serviceCount}`,
    `Required Fields Checked: ${requiredFields.length}`,
    `Violations Found: ${violationCount}`,
    `Affected Services: ${affectedServiceCount}`,
  ].join("\n");

  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const allRows = buildViolationRows(grouped);
  const shownRows = allRows.slice(0, maxResults);
  const headers = ["Team", "Service", "Service ID", "Missing Field"];
  const tableContent =
    shownRows.length > 0 ? formatCSV(headers, shownRows) : "No violations found.";

  const content = [
    "## Audit Summary",
    contextLine,
    "",
    summaryKV,
    "",
    "## Required Field Violations by Team",
    tableContent,
  ].join("\n");

  const { content: trimmed, pagination } = enforceTokenBudget(
    content,
    budget,
    allRows.length,
    shownRows.length,
    0,
  );

  // Step 4: Hints
  const hints: string[] = [
    "Service custom fields require the X-Early-Access header; ensure the PagerDuty integration is configured with early access enabled.",
    "Only fields with required === true contribute to violation counts. Optional fields are not audited.",
    "Services with no team assignment are grouped under 'Unassigned' in the output.",
    "This audit iterates all services (O(N) calls to /services/{id}/custom_fields/values). For large accounts, rate limiting may apply — 429 responses are retried automatically.",
  ];
  if (violationCount === 0) {
    hints.push(
      `No required field violations found — all ${serviceCount} audited services are compliant.`,
    );
  }
  if (violationCount > 0) {
    hints.push(
      `${violationCount} violation(s) detected across ${affectedServiceCount} service(s). Dispatch remediation tasks to the owning teams listed in the violations table.`,
    );
  }
  if (requiredFields.length === 0) {
    hints.push(
      "No required service custom fields are defined in this account. Define required fields via the ServiceCustomField API before running this audit.",
    );
  }
  if (Object.keys(teamMap).length === 0 && violationCount > 0) {
    hints.push(
      "Team names could not be resolved (Teams API unavailable). Violations are shown with team IDs as fallback identifiers.",
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};

void RequiredFieldAuditInput;
