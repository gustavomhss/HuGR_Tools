import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { TerminalFleetAuditInput } from "./schema.js";
import type {
  TerminalFleetAuditParams,
  TerminalLocation,
  TerminalConfiguration,
  TerminalReader,
  TerminalReaderDetail,
  ComplianceResult,
  AuditSummary,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/stripe-output.js";
import { noDataError, validateRequiredString} from "../../adapter/stripe-errors.js";

// ─── Internal types ───────────────────────────────────────────────

interface ListResponse<T> {
  object: string;
  data: T[];
  has_more: boolean;
  url: string;
}

interface ConfigRef {
  id: string;
  is_account_default: boolean | null;
  livemode: boolean;
  settings_summary: {
    bbpos_wisepose_e: object | null;
    stripe_s700: object | null;
    tipping: object | null;
    offline: object | null;
  };
}

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchLocations(
  ctx: ToolContext<StripeClient>,
  params: TerminalFleetAuditParams,
): Promise<ListResponse<TerminalLocation>> {
  return ctx.provider.get<ListResponse<TerminalLocation>>(
    "/v1/terminal/locations",
    { limit: String(params.limit ?? 100) },
  );
}

async function fetchConfiguration(
  ctx: ToolContext<StripeClient>,
  params: TerminalFleetAuditParams,
): Promise<TerminalConfiguration> {
  return ctx.provider.get<TerminalConfiguration>(
    `/v1/terminal/configurations/${params.corporate_config_id}`,
    {},
  );
}

async function fetchReaders(
  ctx: ToolContext<StripeClient>,
  params: TerminalFleetAuditParams,
): Promise<ListResponse<TerminalReader>> {
  return ctx.provider.get<ListResponse<TerminalReader>>(
    "/v1/terminal/readers",
    { location: params.location_id, limit: String(params.limit ?? 100) },
  );
}

async function fetchReaderDetail(
  ctx: ToolContext<StripeClient>,
  readerId: string,
): Promise<TerminalReaderDetail> {
  return ctx.provider.get<TerminalReaderDetail>(
    `/v1/terminal/readers/${readerId}`,
    {},
  );
}

// ─── Compute helpers ──────────────────────────────────────────────

function computeComplianceResult(
  reader: TerminalReader,
  detailResult: PromiseSettledResult<TerminalReaderDetail>,
  corporateConfigId: string,
): ComplianceResult {
  if (detailResult.status === "rejected") {
    return {
      reader_id: reader.id,
      label: reader.label,
      device_type: reader.device_type,
      serial_number: reader.serial_number,
      actual_config_id: null,
      expected_config_id: corporateConfigId,
      result: "UNKNOWN",
      mismatch_detail: "Reader detail unavailable — API error",
    };
  }
  const detail = detailResult.value;
  const actual = detail.configuration;
  let result: "PASS" | "FAIL" | "NO_CONFIG";
  let mismatch_detail: string | null = null;
  if (actual === corporateConfigId) {
    result = "PASS";
  } else if (actual === null || actual === undefined) {
    result = "NO_CONFIG";
  } else {
    result = "FAIL";
    mismatch_detail = `Expected ${corporateConfigId}, found ${actual}`;
  }
  return {
    reader_id: detail.id,
    label: detail.label,
    device_type: detail.device_type,
    serial_number: detail.serial_number,
    actual_config_id: actual ?? null,
    expected_config_id: corporateConfigId,
    result,
    mismatch_detail,
  };
}

function computeAuditSummary(complianceResults: ComplianceResult[]): AuditSummary {
  const pass_count = complianceResults.filter(r => r.result === "PASS").length;
  const fail_count = complianceResults.filter(r => r.result === "FAIL").length;
  const no_config_count = complianceResults.filter(r => r.result === "NO_CONFIG").length;
  const unknown_count = complianceResults.filter(r => r.result === "UNKNOWN").length;
  const total_checked = complianceResults.length;
  const location_ready = fail_count === 0 && no_config_count === 0 && unknown_count === 0;
  const remediation_list = complianceResults
    .filter(r => r.result !== "PASS")
    .map(r => `${r.label} (${r.reader_id}): ${r.result}${r.mismatch_detail ? " — " + r.mismatch_detail : ""}`);
  return { pass_count, fail_count, no_config_count, unknown_count, total_checked, location_ready, remediation_list, compliance_results: complianceResults };
}

// ─── Format helpers ───────────────────────────────────────────────

function buildNamingSection(
  params: TerminalFleetAuditParams,
  locations: TerminalLocation[],
  duplicateDetected: boolean | null,
  locationsFailed: boolean,
): string {
  const lines = [
    "## Location Naming Check",
    `Auditing location: ${params.location_id}`,
    `Total existing locations: ${locationsFailed ? "UNAVAILABLE" : String(locations.length)}`,
  ];
  if (params.location_name) {
    lines.push(`Requested name: ${params.location_name}`);
    lines.push(`Duplicate detected: ${duplicateDetected === true ? "YES" : "NO"}`);
  } else {
    lines.push("Duplicate check: SKIPPED (no location_name provided)");
  }
  return lines.join("\n");
}

function buildConfigSection(config: ConfigRef): string {
  const s = config.settings_summary;
  return [
    "## Corporate Configuration Reference",
    `Config ID: ${config.id}`,
    `Account default: ${config.is_account_default !== null ? String(config.is_account_default) : "N/A"}`,
    `Live mode: ${String(config.livemode)}`,
    `BBPOS WisePOS E: ${s.bbpos_wisepose_e !== null ? "configured" : "not configured"}`,
    `Stripe S700: ${s.stripe_s700 !== null ? "configured" : "not configured"}`,
    `Tipping: ${s.tipping !== null ? "configured" : "not configured"}`,
    `Offline: ${s.offline !== null ? "configured" : "not configured"}`,
  ].join("\n");
}

function buildSummarySection(summary: AuditSummary): string {
  return [
    "## Compliance Summary",
    `Total checked: ${summary.total_checked}`,
    `Pass: ${summary.pass_count}`,
    `Fail: ${summary.fail_count}`,
    `No config: ${summary.no_config_count}`,
    `Unknown: ${summary.unknown_count}`,
    `Location ready: ${String(summary.location_ready)}`,
  ].join("\n");
}

function buildRemediationSection(remediationList: string[]): string {
  const items =
    remediationList.length === 0
      ? ["No remediation required."]
      : remediationList.map(item => `- ${item}`);
  return ["## Remediation Actions", ...items].join("\n");
}

function buildHints(
  params: TerminalFleetAuditParams,
  summary: AuditSummary,
  duplicateDetected: boolean | null,
  hasMore: boolean,
): string[] {
  const hints: string[] = [
    "Terminal configuration IDs use the prefix 'tmc_'. Reader IDs use the prefix 'tmr_'. Location IDs use the prefix 'tml_'.",
    "The configuration field on a reader object holds the ID of the Terminal configuration assigned to that reader. A null value means no configuration has been assigned.",
    "Reader status values: 'online' = actively connected to Stripe, 'offline' = not reachable. Configuration compliance is independent of online/offline status.",
    "Bulk reader configuration assignment requires write operations (PATCH /v1/terminal/readers/{reader}) which are outside this read-only toolkit. Use this tool for pre-setup reference and post-setup verification only.",
    "If has_more is true in the readers list response, not all readers were retrieved. Increase the limit parameter or use starting_after pagination to capture the full fleet.",
  ];
  if (duplicateDetected === true && params.location_name) {
    hints.push(
      `Duplicate location name detected: '${params.location_name}' already exists in the locations list. Resolve naming conflict before completing store setup to avoid operational confusion.`,
    );
  }
  if (summary.location_ready) {
    hints.push(
      `All ${summary.total_checked} readers are compliant with the corporate configuration standard. Location ${params.location_id} is cleared for pre-opening.`,
    );
  }
  if (summary.fail_count > 0) {
    hints.push(
      `${summary.fail_count} reader(s) have a non-standard configuration assigned. Update each failing reader's configuration to ${params.corporate_config_id} before opening.`,
    );
  }
  if (summary.no_config_count > 0) {
    hints.push(
      `${summary.no_config_count} reader(s) have no configuration assigned. Assign the corporate configuration ${params.corporate_config_id} to these readers before opening.`,
    );
  }
  if (summary.unknown_count > 0) {
    hints.push(
      `${summary.unknown_count} reader(s) could not be individually verified due to API errors. Manually inspect these readers or re-run the audit to complete the compliance check.`,
    );
  }
  if (hasMore) {
    hints.push(
      "Not all readers at this location were retrieved (has_more = true). Increase the limit parameter to 100 or use pagination to audit the full fleet.",
    );
  }
  return hints;
}

// ─── Handler ──────────────────────────────────────────────────────

export const terminalFleetAuditHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown>;
  validateRequiredString(p, "location_id");
  validateRequiredString(p, "corporate_config_id");
  const params = rawParams as unknown as TerminalFleetAuditParams;

  // Step 1: Parallel fetch c1 (ENRICHMENT) + c2 (CRITICAL)
  const [locResult, configResult] = await Promise.allSettled([
    fetchLocations(ctx, params),
    fetchConfiguration(ctx, params),
  ]);

  if (configResult.status === "rejected") {
    throw noDataError("Terminal Configuration", `corporate_config_id ${params.corporate_config_id}`);
  }
  const configResponse = configResult.value;
  const locationsFailed = locResult.status === "rejected";
  const locationsList: TerminalLocation[] =
    locResult.status === "fulfilled" ? locResult.value.data : [];

  // t1: duplicate check
  let duplicateDetected: boolean | null = null;
  if (params.location_name && !locationsFailed) {
    const nameLower = params.location_name.toLowerCase();
    duplicateDetected = locationsList.some(
      l => l.display_name.toLowerCase() === nameLower && l.id !== params.location_id,
    );
  }

  // t2: config reference
  const configReference: ConfigRef = {
    id: configResponse.id,
    is_account_default: configResponse.is_account_default ?? null,
    livemode: configResponse.livemode,
    settings_summary: {
      bbpos_wisepose_e: configResponse.bbpos_wisepose_e ?? null,
      stripe_s700: configResponse.stripe_s700 ?? null,
      tipping: configResponse.tipping ?? null,
      offline: configResponse.offline ?? null,
    },
  };

  // Step 2: c3 CRITICAL
  const readersResponse = await fetchReaders(ctx, params);
  if (readersResponse.data.length === 0) {
    // No readers — return clean audit report
    const content = [
      `Location ${params.location_id}: 0/0 readers compliant | 0 FAIL | 0 NO_CONFIG | 0 UNKNOWN | Ready: false`,
      "",
      buildNamingSection(params, locationsList, duplicateDetected, locationsFailed),
      "",
      buildConfigSection(configReference),
      "",
      "## Reader Compliance Results",
      "No terminal readers registered at this location.",
      "",
      "## Compliance Summary",
      "Total checked: 0",
      "Pass: 0",
      "Fail: 0",
      "No config: 0",
      "Unknown: 0",
      "Location ready: false",
      "",
      "## Remediation Actions",
      "- Register terminal readers at this location before completing all 37 workers audit.",
    ].join("\n");
    const hints = [
      "No terminal readers found at this location. Register readers via POST /v1/terminal/readers with the location parameter.",
      "Terminal configuration IDs use the prefix 'tmc_'. Reader IDs use the prefix 'tmr_'. Location IDs use the prefix 'tml_'.",
    ];
    return { content, hints };
  }

  // Step 3: c4 parallel per reader (ENRICHMENT)
  const readers = readersResponse.data;
  const detailResults = await Promise.allSettled(
    readers.map(r => fetchReaderDetail(ctx, r.id)),
  );

  // t4+t5: compliance + aggregate
  const complianceResults = readers.map((r, i) =>
    computeComplianceResult(r, detailResults[i] as PromiseSettledResult<TerminalReaderDetail>, params.corporate_config_id),
  );
  const summary = computeAuditSummary(complianceResults);

  // Format output
  const budget = getTokenBudget("detailed", ctx.env);
  const maxResults = getMaxResults("detailed");
  const shown = complianceResults.slice(0, maxResults);
  const headers = ["Reader ID", "Label", "Device Type", "Expected Config", "Actual Config", "Result"];
  const rows: Record<string, string>[] = shown.map(r => ({
    "Reader ID": r.reader_id,
    "Label": r.label,
    "Device Type": r.device_type,
    "Expected Config": r.expected_config_id,
    "Actual Config": r.actual_config_id ?? "NONE",
    "Result": r.result,
  }));
  const complianceTable = `## Reader Compliance Results\n${formatCSV(headers, rows)}`;
  const contextLine = `Location ${params.location_id}: ${summary.pass_count}/${summary.total_checked} readers compliant | ${summary.fail_count} FAIL | ${summary.no_config_count} NO_CONFIG | ${summary.unknown_count} UNKNOWN | Ready: ${String(summary.location_ready)}`;
  const content = [
    contextLine, "",
    buildNamingSection(params, locationsList, duplicateDetected, locationsFailed), "",
    buildConfigSection(configReference), "",
    complianceTable, "",
    buildSummarySection(summary), "",
    buildRemediationSection(summary.remediation_list),
  ].join("\n");

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, summary.total_checked, shown.length, 0,
  );

  return {
    content: trimmed,
    hints: buildHints(params, summary, duplicateDetected, readersResponse.has_more),
    pagination,
  };
};

void TerminalFleetAuditInput;
