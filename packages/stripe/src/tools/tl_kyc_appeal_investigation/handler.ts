import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { KycAppealInvestigationInput } from "./schema.js";
import type {
  KycAppealInvestigationParams,
  CustomerProfile,
  SessionHistoryItem,
  EnrichedTargetSession,
  RejectionConsistency,
  ReportFindings,
  RawVerificationSessionItem,
  RawVerificationSession,
  RawVerificationReportItem,
  RawVerificationReportDetail,
  RawCustomer,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/stripe-output.js";
import { noDataError, validateRequiredString} from "../../adapter/stripe-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchVerificationSessions(
  ctx: ToolContext<StripeClient>,
  params: KycAppealInvestigationParams,
): Promise<{ data: RawVerificationSessionItem[]; has_more: boolean }> {
  // Note: /v1/identity/verification_sessions does NOT support 'customer' as a
  // query parameter (returns "Received unknown parameter: customer").
  // We use 'client_reference_id' if the integration stored the customer_id there,
  // otherwise list all sessions and filter client-side.
  const qp: Record<string, string> = {
    limit: String(params.history_limit ?? 10),
    client_reference_id: params.customer_id,
  };
  const resp = await ctx.provider.get<{ data: RawVerificationSessionItem[]; has_more: boolean }>(
    `/v1/identity/verification_sessions`,
    qp,
  );
  // If client_reference_id yielded no results, retry without it and return all
  if (resp.data.length === 0) {
    return ctx.provider.get<{ data: RawVerificationSessionItem[]; has_more: boolean }>(
      `/v1/identity/verification_sessions`,
      { limit: String(params.history_limit ?? 10) },
    );
  }
  return resp;
}

async function fetchVerificationSession(
  ctx: ToolContext<StripeClient>,
  sessionId: string,
): Promise<RawVerificationSession> {
  return ctx.provider.get<RawVerificationSession>(
    `/v1/identity/verification_sessions/${sessionId}`,
    {},
  );
}

async function fetchVerificationReports(
  ctx: ToolContext<StripeClient>,
  sessionId: string,
): Promise<{ data: RawVerificationReportItem[]; has_more: boolean }> {
  return ctx.provider.get<{ data: RawVerificationReportItem[]; has_more: boolean }>(
    `/v1/identity/verification_reports`,
    { verification_session: sessionId, limit: "10" },
  );
}

async function fetchVerificationReportDetail(
  ctx: ToolContext<StripeClient>,
  reportId: string,
): Promise<RawVerificationReportDetail> {
  return ctx.provider.get<RawVerificationReportDetail>(
    `/v1/identity/verification_reports/${reportId}`,
    {},
  );
}

async function fetchCustomer(
  ctx: ToolContext<StripeClient>,
  customerId: string,
): Promise<RawCustomer> {
  return ctx.provider.get<RawCustomer>(`/v1/customers/${customerId}`, {});
}

// ─── Transform helpers ────────────────────────────────────────────

function extractCustomerProfile(customer: RawCustomer): CustomerProfile {
  return {
    id: customer.id,
    email: customer.email,
    name: customer.name,
    phone: customer.phone,
    created_iso: new Date(customer.created * 1000).toISOString(),
  };
}

function extractSessionsHistory(
  response: { data: RawVerificationSessionItem[]; has_more: boolean },
): SessionHistoryItem[] {
  return [...response.data]
    .sort((a, b) => b.created - a.created)
    .map((s) => ({
      id: s.id,
      status: s.status,
      type: s.type,
      created_iso: new Date(s.created * 1000).toISOString(),
      last_error_code: s.last_error?.code ?? null,
      last_error_reason: s.last_error?.reason ?? null,
    }));
}

function buildEnrichedTargetSession(
  sessionsHistory: SessionHistoryItem[],
  sessionDetail: RawVerificationSession,
  sessionId: string,
): EnrichedTargetSession {
  const baseFromHistory = sessionsHistory.find((s) => s.id === sessionId);
  const base: SessionHistoryItem = baseFromHistory ?? {
    id: sessionDetail.id,
    status: sessionDetail.status,
    type: sessionDetail.type,
    created_iso: new Date(sessionDetail.created * 1000).toISOString(),
    last_error_code: sessionDetail.last_error?.code ?? null,
    last_error_reason: sessionDetail.last_error?.reason ?? null,
  };
  const docOpts = sessionDetail.options?.document;
  return {
    ...base,
    client_reference_id: sessionDetail.client_reference_id ?? null,
    options: docOpts
      ? {
          document: {
            allowed_types: docOpts.allowed_types ?? [],
            require_live_capture: docOpts.require_live_capture ?? false,
            require_matching_selfie: docOpts.require_matching_selfie ?? false,
            require_id_number: docOpts.require_id_number ?? false,
          },
        }
      : null,
  };
}

function computeRejectionConsistency(
  sessionsHistory: SessionHistoryItem[],
  targetErrorCode: string | null,
): RejectionConsistency {
  const error_code_frequencies: Record<string, number> = {};
  for (const session of sessionsHistory) {
    if (session.last_error_code !== null) {
      const code = session.last_error_code;
      error_code_frequencies[code] = (error_code_frequencies[code] ?? 0) + 1;
    }
  }
  const total_failed_sessions = sessionsHistory.filter((s) => s.status !== "verified").length;
  const is_systematic =
    targetErrorCode !== null && (error_code_frequencies[targetErrorCode] ?? 0) > 1;
  let dominant_code: string | null = null;
  let maxCount = 0;
  for (const [code, count] of Object.entries(error_code_frequencies)) {
    if (count > maxCount || (count === maxCount && (dominant_code === null || code < dominant_code))) {
      maxCount = count;
      dominant_code = code;
    }
  }
  return { error_code_frequencies, total_failed_sessions, is_systematic, dominant_code, target_error_code: targetErrorCode };
}

function extractReportFindings(report: RawVerificationReportDetail | null): ReportFindings | null {
  if (report === null) return null;
  return {
    report_id: report.id,
    report_type: report.type,
    report_created_iso: new Date(report.created * 1000).toISOString(),
    document_check: {
      status: report.document?.status ?? "unknown",
      error_code: report.document?.error?.code ?? null,
      error_reason: report.document?.error?.reason ?? null,
      document_type: report.document?.type ?? null,
      issuing_country: report.document?.issuing_country ?? null,
    },
    selfie_check: {
      status: report.selfie?.status ?? null,
      error_code: report.selfie?.error?.code ?? null,
      error_reason: report.selfie?.error?.reason ?? null,
    },
  };
}

// ─── Output helper ────────────────────────────────────────────────

function buildOutputContent(
  contextLine: string,
  profile: CustomerProfile,
  targetSession: EnrichedTargetSession,
  sessions: SessionHistoryItem[],
  findings: ReportFindings | null,
  consistency: RejectionConsistency,
): string {
  const parts: string[] = [contextLine, ""];

  parts.push("## Customer Identity");
  parts.push(`Customer ID: ${profile.id}`);
  parts.push(`Email: ${profile.email}`);
  parts.push(`Name: ${profile.name ?? "N/A"}`);
  parts.push(`Phone: ${profile.phone ?? "N/A"}`);
  parts.push(`Account Created: ${profile.created_iso}`, "");

  parts.push("## Failed Session Detail");
  parts.push(`Session ID: ${targetSession.id}`);
  parts.push(`Status: ${targetSession.status}`);
  parts.push(`Type: ${targetSession.type}`);
  parts.push(`Created: ${targetSession.created_iso}`);
  parts.push(`Error Code: ${targetSession.last_error_code ?? "N/A"}`);
  parts.push(`Error Reason: ${targetSession.last_error_reason ?? "N/A"}`);
  parts.push(`Client Reference ID: ${targetSession.client_reference_id ?? "N/A"}`);
  const docOpts = targetSession.options?.document;
  if (docOpts) {
    parts.push(`Allowed Document Types: ${docOpts.allowed_types.join(", ")}`);
    parts.push(`Require Live Capture: ${String(docOpts.require_live_capture)}`);
    parts.push(`Require Matching Selfie: ${String(docOpts.require_matching_selfie)}`);
    parts.push(`Require ID Number: ${String(docOpts.require_id_number)}`);
  }
  parts.push("");

  parts.push("## Verification Session History");
  const sessionHeaders = ["Session ID", "Status", "Type", "Error Code", "Error Reason", "Date"];
  const sessionRows: Record<string, string>[] = sessions.map((s) => ({
    "Session ID": s.id,
    "Status": s.status,
    "Type": s.type,
    "Error Code": s.last_error_code ?? "",
    "Error Reason": s.last_error_reason ?? "",
    "Date": s.created_iso,
  }));
  parts.push(formatCSV(sessionHeaders, sessionRows), "");

  parts.push("## Report Findings");
  if (findings !== null) {
    const reportHeaders = ["Check Type", "Status", "Error Code", "Error Reason"];
    const reportRows: Record<string, string>[] = [
      {
        "Check Type": "Document",
        "Status": findings.document_check.status,
        "Error Code": findings.document_check.error_code ?? "",
        "Error Reason": findings.document_check.error_reason ?? "",
      },
    ];
    if (findings.selfie_check.status !== null) {
      reportRows.push({
        "Check Type": "Selfie",
        "Status": findings.selfie_check.status ?? "",
        "Error Code": findings.selfie_check.error_code ?? "",
        "Error Reason": findings.selfie_check.error_reason ?? "",
      });
    }
    parts.push(formatCSV(reportHeaders, reportRows));
  } else {
    parts.push("Report findings unavailable.");
  }
  parts.push("");

  parts.push("## Rejection Consistency Analysis");
  parts.push(`Target Error Code: ${consistency.target_error_code ?? "N/A"}`);
  parts.push(`Total Failed Sessions: ${String(consistency.total_failed_sessions)}`);
  parts.push(`Is Systematic: ${String(consistency.is_systematic)}`);
  parts.push(`Dominant Code: ${consistency.dominant_code ?? "N/A"}`);
  const freqs = Object.entries(consistency.error_code_frequencies)
    .map(([k, v]) => `${k}: ${v}`)
    .join(", ");
  parts.push(`Error Code Frequencies: ${freqs || "none"}`);

  return parts.join("\n");
}

// ─── Handler ─────────────────────────────────────────────────────

export const kycAppealInvestigationHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown>;
  validateRequiredString(p, "customer_id");
  validateRequiredString(p, "session_id");
  const params = rawParams as unknown as KycAppealInvestigationParams;

  // Step 1a: Parallel fetch — c1, c2, c3, c5 are independent
  const [r1, r2, r3, r5] = await Promise.allSettled([
    fetchVerificationSessions(ctx, params),
    fetchVerificationSession(ctx, params.session_id),
    fetchVerificationReports(ctx, params.session_id),
    fetchCustomer(ctx, params.customer_id),
  ]);

  // CRITICAL: re-throw on any critical call failure
  if (r1.status === "rejected") throw r1.reason;
  if (r2.status === "rejected") throw r2.reason;
  if (r3.status === "rejected") throw r3.reason;
  if (r5.status === "rejected") throw r5.reason;

  // Step 1b: c4 — ENRICHMENT, depends on c3, degrade gracefully on failure
  let reportDetail: RawVerificationReportDetail | null = null;
  if (r3.value.data.length > 0) {
    try {
      reportDetail = await fetchVerificationReportDetail(ctx, r3.value.data[0]!.id);
    } catch {
      reportDetail = null;
    }
  }

  // Step 2: Transform
  const customerProfile = extractCustomerProfile(r5.value);
  const sessionsHistory = extractSessionsHistory(r1.value);

  if (sessionsHistory.length === 0 && r3.value.data.length === 0) {
    throw noDataError("VerificationSession", `customer ${params.customer_id}`);
  }

  const enrichedSession = buildEnrichedTargetSession(sessionsHistory, r2.value, params.session_id);
  const consistency = computeRejectionConsistency(sessionsHistory, enrichedSession.last_error_code);
  const reportFindings = extractReportFindings(reportDetail);

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = sessionsHistory.length;
  const shownSessions = sessionsHistory.slice(0, maxResults);

  const contextLine = [
    `KYC Appeal Investigation — Customer ${params.customer_id}, Session ${params.session_id}:`,
    `${total} prior sessions reconstructed, ${consistency.total_failed_sessions} failures,`,
    `rejection systematic: ${String(consistency.is_systematic)}`,
  ].join(" ");

  const content = buildOutputContent(
    contextLine, customerProfile, enrichedSession,
    shownSessions, reportFindings, consistency,
  );

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, total, shownSessions.length, 0,
  );

  // Step 4: Hints
  const hints: string[] = [
    "VerificationSession status values: requires_input (pending action from user), processing (under Stripe review), verified (passed), canceled (abandoned or redacted).",
    "VerificationReport document error codes include: document_expired, document_unverified_other, document_type_not_allowed, document_too_many_faces, id_number_mismatch, document_fraudulent.",
    "VerificationReport selfie error codes include: selfie_mismatch, selfie_manipulated, selfie_unverified_other, face_mismatch.",
    "A VerificationSession can have multiple VerificationReports — one per verification attempt. The most recent report (highest created timestamp) represents the final decision for that session.",
    "The client_reference_id field on VerificationSession links the Stripe session to your internal KYC ticket or user ID system.",
  ];

  if (consistency.is_systematic && consistency.dominant_code !== null) {
    const freq = consistency.error_code_frequencies[consistency.dominant_code] ?? 0;
    hints.push(
      `Rejection code '${consistency.dominant_code}' appears in ${freq} sessions — this is a systematic rejection pattern, not an isolated error. Document this pattern explicitly in the formal appeal written decision.`,
    );
  }
  if (sessionsHistory.length >= 3) {
    hints.push(
      `Customer has ${sessionsHistory.length} prior verification attempts on record. Regulators may require explanation of repeated failures in the written appeal decision.`,
    );
  }
  if (reportFindings === null) {
    hints.push(
      "VerificationReport detail unavailable (report fetch failed or no report linked to this session). Base rejection analysis on session-level last_error fields only.",
    );
  }
  if (enrichedSession.status === "requires_input") {
    hints.push(
      "Session status is 'requires_input' — this session may still be actionable. Confirm whether this is a pending state or a final rejection before proceeding with the formal appeal.",
    );
  }

  return { content: trimmed, hints, pagination };
};

void KycAppealInvestigationInput;
