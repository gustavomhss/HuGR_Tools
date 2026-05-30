import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { KycSessionTriageInput } from "./schema.js";
import type {
  KycSessionTriageParams,
  VerificationSession,
  VerificationReport,
  SessionListResponse,
  SessionHistoryItem,
  CustomerResponse,
  CheckRow,
  ReportDetails,
  SessionDetails,
  CustomerDetails,
  PriorSession,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/stripe-output.js";
import { noDataError, validateRequiredString} from "../../adapter/stripe-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchSession(ctx: ToolContext<StripeClient>, sessionId: string): Promise<VerificationSession> {
  return ctx.provider.get<VerificationSession>(
    `/v1/identity/verification_sessions/${sessionId}`,
    {},
  );
}

async function fetchReport(ctx: ToolContext<StripeClient>, reportId: string): Promise<VerificationReport> {
  return ctx.provider.get<VerificationReport>(
    `/v1/identity/verification_reports/${reportId}`,
    {},
  );
}

async function fetchSessionHistory(
  ctx: ToolContext<StripeClient>,
  customerId: string,
  limit: number,
): Promise<SessionListResponse> {
  return ctx.provider.get<SessionListResponse>("/v1/identity/verification_sessions", {
    customer: customerId,
    limit: String(limit),
  });
}

async function fetchCustomer(ctx: ToolContext<StripeClient>, customerId: string): Promise<CustomerResponse> {
  return ctx.provider.get<CustomerResponse>(`/v1/customers/${customerId}`, {});
}

// ─── Extract helpers ─────────────────────────────────────────────

function extractSessionDetails(session: VerificationSession, ageHours: number): SessionDetails {
  return {
    id: session.id,
    status: session.status,
    type: session.type,
    customer: session.customer,
    last_verification_report: session.last_verification_report,
    last_error_code: session.last_error?.code ?? null,
    last_error_reason: session.last_error?.reason ?? null,
    created: session.created,
    require_matching_selfie: session.options?.document?.require_matching_selfie ?? false,
    allowed_types: session.options?.document?.allowed_types ?? [],
    session_age_hours: ageHours,
  };
}

function extractReportDetails(report: VerificationReport): ReportDetails {
  const checks: CheckRow[] = [
    {
      check: "Document",
      status: report.document?.status ?? "unavailable",
      error_code: report.document?.error?.code ?? null,
      detail: report.document?.error?.reason ?? null,
    },
    {
      check: "Selfie",
      status: report.selfie?.status ?? "unavailable",
      error_code: report.selfie?.error?.code ?? null,
      detail: report.selfie?.error?.reason ?? null,
    },
    {
      check: "ID Number",
      status: report.id_number?.status ?? "unavailable",
      error_code: report.id_number?.error?.code ?? null,
      detail: report.id_number?.error?.reason ?? null,
    },
  ];
  const first = report.document?.first_name ?? "";
  const last = report.document?.last_name ?? "";
  const expiryDate = report.document?.expiry_date;
  const docExpiry = expiryDate
    ? `${expiryDate.year}-${String(expiryDate.month).padStart(2, "0")}-${String(expiryDate.day).padStart(2, "0")}`
    : null;
  return {
    checks,
    extracted_name: `${first} ${last}`.trim(),
    doc_type: report.document?.type ?? null,
    doc_expiry: docExpiry,
    doc_address: report.document?.address ?? null,
  };
}

function extractPriorSessions(data: SessionHistoryItem[], sessionId: string): PriorSession[] {
  return data
    .filter((s) => s.id !== sessionId)
    .sort((a, b) => b.created - a.created)
    .map((s) => ({
      session_id: s.id,
      status: s.status,
      type: s.type,
      created_at: new Date(s.created * 1000).toISOString(),
      last_error_code: s.last_error?.code ?? null,
    }));
}

function extractCustomerDetails(customer: CustomerResponse): CustomerDetails {
  return {
    id: customer.id,
    email: customer.email,
    name: customer.name,
    phone: customer.phone,
    stripe_created_at: new Date(customer.created * 1000).toISOString(),
    address: customer.address,
  };
}

// ─── Compute helpers ─────────────────────────────────────────────

function deriveFailureCategory(code: string | null): string | null {
  if (!code) return null;
  const docQuality = [
    "document_expired",
    "document_unverified_other",
    "document_type_not_supported",
    "country_not_supported",
    "under_supported_age",
  ];
  const identityMismatch = [
    "selfie_mismatch",
    "selfie_unverified_other",
    "id_number_mismatch",
    "id_number_insufficient_document_data",
  ];
  if (docQuality.includes(code)) return "DOCUMENT_QUALITY";
  if (identityMismatch.includes(code)) return "IDENTITY_MISMATCH";
  if (code === "consent_declined") return "CONSENT";
  return "OTHER";
}

function computeNameMatch(reportName: string | null, customerName: string | null): boolean | null {
  if (!reportName || customerName === null || customerName === undefined) return null;
  return reportName.toLowerCase().trim() === customerName.toLowerCase().trim();
}

// ─── Output builders ─────────────────────────────────────────────

function buildOverviewSection(
  session: SessionDetails,
  slaAtRisk: boolean,
  failureCategory: string | null,
): string {
  const lines = [
    `Session ID: ${session.id}`,
    `Status: ${session.status}`,
    `Type: ${session.type}`,
    `Customer: ${session.customer ?? "none"}`,
    `Age: ${session.session_age_hours}h`,
    `SLA at Risk: ${slaAtRisk ? "YES — escalate immediately" : "No"}`,
    `Requires Selfie: ${session.require_matching_selfie}`,
    `Allowed Doc Types: ${session.allowed_types.join(", ") || "none"}`,
  ];
  if (session.last_error_code) {
    lines.push(`Error Code: ${session.last_error_code}`);
    lines.push(`Error Reason: ${session.last_error_reason ?? ""}`);
  }
  if (failureCategory) lines.push(`Failure Category: ${failureCategory}`);
  return `## KYC Session Overview\n${lines.join("\n")}`;
}

function buildChecksSection(report: ReportDetails | null): string {
  if (report === null) return "## Verification Checks\nNo report available.";
  const headers = ["Check", "Status", "Error Code", "Detail"];
  const rows: Record<string, string>[] = report.checks.map((c) => ({
    "Check": c.check,
    "Status": c.status,
    "Error Code": c.error_code ?? "",
    "Detail": c.detail ?? "",
  }));
  return `## Verification Checks\n${formatCSV(headers, rows)}`;
}

function buildCrossCheckSection(
  report: ReportDetails | null,
  customer: CustomerDetails | null,
  nameMatch: boolean | null,
): string {
  const lines: string[] = [];
  if (report !== null) {
    lines.push(`Extracted Name: ${report.extracted_name || "N/A"}`);
    lines.push(`Document Type: ${report.doc_type ?? "N/A"}`);
    lines.push(`Document Expiry: ${report.doc_expiry ?? "N/A"}`);
  }
  if (customer !== null) {
    lines.push(`Customer Name: ${customer.name ?? "N/A"}`);
    lines.push(`Customer Email: ${customer.email ?? "N/A"}`);
    lines.push(`Customer Phone: ${customer.phone ?? "N/A"}`);
    lines.push(`Customer Since: ${customer.stripe_created_at}`);
  } else {
    lines.push("Customer: Not available");
  }
  const matchLabel = nameMatch === true ? "Yes" : nameMatch === false ? "No — verify before approving" : "N/A";
  lines.push(`Name Match: ${matchLabel}`);
  return `## Document & Customer Cross-Check\n${lines.join("\n")}`;
}

function buildPriorHistorySection(priorSessions: PriorSession[]): string {
  if (priorSessions.length === 0) return "## Prior Session History\nNo prior sessions found.";
  const headers = ["Session ID", "Status", "Type", "Created At", "Last Error Code"];
  const rows: Record<string, string>[] = priorSessions.map((s) => ({
    "Session ID": s.session_id,
    "Status": s.status,
    "Type": s.type,
    "Created At": s.created_at,
    "Last Error Code": s.last_error_code ?? "",
  }));
  return `## Prior Session History\n${formatCSV(headers, rows)}`;
}

function buildHints(
  slaAtRisk: boolean,
  ageHours: number,
  failureCategory: string | null,
  allowedTypes: string[],
  priorSessionCount: number,
  nameMatch: boolean | null,
): string[] {
  const hints: string[] = [
    "VerificationSession status values: requires_input (action needed from customer or analyst), processing (Stripe is reviewing), verified (identity confirmed), canceled (session was abandoned or manually canceled).",
    "Verification check status values: verified (check passed), unverified (check failed), unavailable (check was not performed for this session type).",
    "last_error.code values: document_expired, document_unverified_other, document_type_not_supported, selfie_mismatch, selfie_unverified_other, id_number_insufficient_document_data, consent_declined, under_supported_age, country_not_supported.",
    "SLA window is 2 hours from session creation for business account onboarding approval. Sessions older than 1.5 hours are approaching the critical SLA threshold and require immediate action.",
  ];
  if (slaAtRisk) {
    hints.push(`SLA WARNING: session is ${ageHours}h old — 2-hour business onboarding SLA is at risk. Escalate to senior analyst immediately.`);
  }
  if (failureCategory === "DOCUMENT_QUALITY") {
    hints.push(`Document quality failure — request re-submission with a valid, unexpired, clearly photographed government-issued ID. Allowed types for this session: ${allowedTypes.join(", ")}.`);
  }
  if (failureCategory === "IDENTITY_MISMATCH") {
    hints.push("Identity mismatch detected — selfie or ID number did not match the submitted document. Flag for manual analyst review before approving account.");
  }
  if (failureCategory === "CONSENT") {
    hints.push("Consent declined — customer did not complete identity verification consent flow. Contact customer to re-initiate session with explicit consent.");
  }
  if (priorSessionCount > 0) {
    hints.push(`${priorSessionCount} prior verification session(s) found for this customer — review history for repeated failure patterns or inconsistent document submissions.`);
  }
  if (nameMatch === false) {
    hints.push("Name mismatch: document extracted name does not match Stripe customer record name — verify customer record accuracy before approving or escalate for manual identity check.");
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const kycSessionTriageHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown>;
  validateRequiredString(p, "session_id");
  const params = rawParams as unknown as KycSessionTriageParams;

  // Step 1: Fetch session (c1 — CRITICAL, sequential)
  const session = await fetchSession(ctx, params.session_id);
  if (!session.id) throw noDataError("VerificationSession", `session ID ${params.session_id}`);

  // Step 2: Parallel calls — c2 (CRITICAL if applicable), c3+c4 (ENRICHMENT)
  const reportId = session.last_verification_report;
  const customerId = session.customer;
  const emptyHistory: SessionListResponse = { object: "list", data: [], has_more: false };

  const [r2, r3, r4] = await Promise.allSettled([
    reportId ? fetchReport(ctx, reportId) : Promise.resolve(null as VerificationReport | null),
    customerId ? fetchSessionHistory(ctx, customerId, params.limit ?? 5) : Promise.resolve(emptyHistory),
    customerId ? fetchCustomer(ctx, customerId) : Promise.resolve(null as CustomerResponse | null),
  ]);

  // c2 is CRITICAL — raise if attempted and failed
  if (reportId && r2.status === "rejected") throw r2.reason as Error;

  const report = r2.status === "fulfilled" ? r2.value : null;
  const historyData = r3.status === "fulfilled" ? r3.value : emptyHistory;
  const customerData = r4.status === "fulfilled" ? r4.value : null;

  // Step 3: Transform (t1–t5)
  const ageHours = Math.round((Date.now() / 1000 - session.created) / 36) / 100;
  const sessionDet = extractSessionDetails(session, ageHours);
  const reportDet = reportId && report ? extractReportDetails(report) : null;
  const priorSessions = extractPriorSessions(historyData.data, params.session_id);
  const customerDet = customerData ? extractCustomerDetails(customerData) : null;
  const slaAtRisk = ageHours > 1.5;
  const nameMatch = computeNameMatch(reportDet?.extracted_name ?? null, customerDet?.name ?? null);
  const failureCategory = deriveFailureCategory(sessionDet.last_error_code);

  // Step 4: Format output
  const budget = getTokenBudget("detailed", ctx.env);
  const maxResults = getMaxResults("detailed");
  const shownSessions = priorSessions.slice(0, maxResults);
  const contextLine = `Session ${sessionDet.id} — status: ${sessionDet.status} — age: ${ageHours}h — customer: ${customerId ?? "none"}`;
  const content = [
    contextLine,
    buildOverviewSection(sessionDet, slaAtRisk, failureCategory),
    buildChecksSection(reportDet),
    buildCrossCheckSection(reportDet, customerDet, nameMatch),
    buildPriorHistorySection(shownSessions),
  ].join("\n\n");

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, priorSessions.length, shownSessions.length, 0,
  );

  // Step 5: Hints
  const hints = buildHints(
    slaAtRisk, ageHours, failureCategory, sessionDet.allowed_types, priorSessions.length, nameMatch,
  );

  return { content: trimmed, hints, pagination };
};

void KycSessionTriageInput;
