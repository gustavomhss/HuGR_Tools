import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type {
  AbuseCaseInvestigationParams,
  AbuseReportResult,
  EmailEntry,
  MitigationEntry,
  AccountResult,
  CaseSummary,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchAbuseReport(
  ctx: ToolContext<CloudflareClient>,
  params: AbuseCaseInvestigationParams,
): Promise<CloudflareResponse<AbuseReportResult>> {
  return ctx.provider.get<AbuseReportResult>(
    `/accounts/${params.account_id}/abuse-reports/${params.report_id}`,
  );
}

async function fetchAbuseReportEmails(
  ctx: ToolContext<CloudflareClient>,
  params: AbuseCaseInvestigationParams,
): Promise<CloudflareResponse<EmailEntry[]>> {
  return ctx.provider.get<EmailEntry[]>(
    `/accounts/${params.account_id}/abuse-reports/${params.report_id}/emails`,
  );
}

async function fetchAbuseReportMitigations(
  ctx: ToolContext<CloudflareClient>,
  params: AbuseCaseInvestigationParams,
): Promise<CloudflareResponse<MitigationEntry[]>> {
  return ctx.provider.get<MitigationEntry[]>(
    `/accounts/${params.account_id}/abuse-reports/${params.report_id}/mitigations`,
  );
}

async function fetchAccount(
  ctx: ToolContext<CloudflareClient>,
  params: AbuseCaseInvestigationParams,
): Promise<CloudflareResponse<AccountResult>> {
  return ctx.provider.get<AccountResult>(`/accounts/${params.account_id}`);
}

// ─── Format helpers ──────────────────────────────────────────────

function formatCaseSummaryKV(summary: CaseSummary): string {
  return [
    "## Case Summary",
    `Report ID: ${summary.report_id}`,
    `Report Type: ${summary.report_type}`,
    `Current Status: ${summary.current_status}`,
    `Created At: ${summary.created_at}`,
    `Email Count: ${summary.email_count}`,
    `Mitigation Count: ${summary.mitigation_count}`,
    `Account Name: ${summary.account_name}`,
    `Active Appeal: ${summary.has_active_appeal}`,
  ].join("\n");
}

function formatReportDetailsKV(report: AbuseReportResult): string {
  return [
    "## Report Details",
    `ID: ${report.id}`,
    `Type: ${report.type}`,
    `Status: ${report.status}`,
    `Created At: ${report.created_at}`,
    `Updated At: ${report.updated_at}`,
    `Reporter Email: ${report.reporter_email}`,
    `Reported Account ID: ${report.reported_account_id}`,
    `Content: ${report.content}`,
    `URLs: ${report.urls.length > 0 ? report.urls.join(", ") : "None"}`,
  ].join("\n");
}

function buildHints(
  report: AbuseReportResult,
  emailThread: EmailEntry[],
  mitigations: MitigationEntry[],
  hasActiveAppeal: boolean,
  degraded: string[],
  params: AbuseCaseInvestigationParams,
): string[] {
  const hints: string[] = [
    "Abuse report status values indicate the investigation lifecycle stage (e.g., open, under_review, resolved, closed)",
    "Mitigation types may include account suspension, content removal, feature restriction, or warning",
    `To submit an appeal review, use POST /accounts/${params.account_id}/abuse-reports/${params.report_id}/mitigations/appeal (RequestReview action) — not performed by this tool`,
  ];
  if (mitigations.length > 0) {
    hints.push(`${mitigations.length} enforcement action(s) applied — review enforcement history before adjudicating any appeal`);
  }
  if (report.status === "open") {
    hints.push("Report is still open — no enforcement action has been taken yet");
  }
  if (emailThread.length === 0) {
    hints.push("No email communications found for this report — communications may be pending or the channel was not used");
  }
  if (hasActiveAppeal) {
    hints.push("An active appeal is in progress — adjudication decision required before closing this case");
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const abuseCaseInvestigationHandler = async (
  rawParams: AbuseCaseInvestigationParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as AbuseCaseInvestigationParams;

  // Step 1: Fetch critical report first (c1 — CRITICAL)
  const reportResponse = await fetchAbuseReport(ctx, params);
  const report = reportResponse.result;
  if (!report) throw noDataError("AbuseReport", `report ${params.report_id} in account ${params.account_id}`);

  // Fetch enrichment data in parallel (c2, c3, c4)
  const [emailsResult, mitigationsResult, accountResult] = await Promise.allSettled([
    fetchAbuseReportEmails(ctx, params),
    fetchAbuseReportMitigations(ctx, params),
    fetchAccount(ctx, params),
  ]);

  // Step 2: Transform (t2, t3, t4, t5)
  const emailThread: EmailEntry[] = emailsResult.status === "fulfilled"
    ? [...(emailsResult.value.result ?? [])].sort((a, b) => a.sent_at.localeCompare(b.sent_at))
    : [];
  const mitigations: MitigationEntry[] = mitigationsResult.status === "fulfilled"
    ? [...(mitigationsResult.value.result ?? [])].sort((a, b) => b.applied_at.localeCompare(a.applied_at))
    : [];
  const accountInfo: AccountResult = accountResult.status === "fulfilled" && accountResult.value.result
    ? accountResult.value.result
    : { id: params.account_id, name: "Unknown", created_on: null };

  const degraded: string[] = [];
  if (emailsResult.status === "rejected") degraded.push("EmailThread");
  if (mitigationsResult.status === "rejected") degraded.push("MitigationHistory");
  if (accountResult.status === "rejected") degraded.push("Account");

  const hasActiveAppeal = mitigations.some(m => m.status === "appealed");
  const caseSummary: CaseSummary = {
    report_id: report.id,
    report_type: report.type,
    current_status: report.status,
    created_at: report.created_at,
    email_count: emailThread.length,
    mitigation_count: mitigations.length,
    account_name: accountInfo.name,
    has_active_appeal: hasActiveAppeal,
  };

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxEmailRows = getMaxResults("concise");

  const emailRows: Record<string, string>[] = emailThread.map(e => ({
    "Sent At": e.sent_at,
    "Direction": e.direction,
    "Subject": e.subject,
    "From": e.from_address,
    "To": e.to_address,
  }));
  const shownEmails = emailRows.slice(0, maxEmailRows);
  const emailCSV = shownEmails.length > 0
    ? formatCSV(["Sent At", "Direction", "Subject", "From", "To"], shownEmails)
    : "No email communications recorded.";

  const mitRows: Record<string, string>[] = mitigations.map(m => ({
    "Applied At": m.applied_at,
    "Type": m.type,
    "Status": m.status,
    "Description": m.description,
  }));
  const maxMitRows = getMaxResults("concise");
  const shownMit = mitRows.slice(0, maxMitRows);
  const mitCSV = shownMit.length > 0
    ? formatCSV(["Applied At", "Type", "Status", "Description"], shownMit)
    : "No mitigations recorded.";

  const contextLine = `Abuse case ${params.report_id} for account ${params.account_id} — status: ${caseSummary.current_status} | ${caseSummary.mitigation_count} mitigations, ${caseSummary.email_count} emails`;
  const content = [
    contextLine,
    formatCaseSummaryKV(caseSummary),
    formatReportDetailsKV(report),
    `## Email Thread\n${emailCSV}`,
    `## Mitigation History\n${mitCSV}`,
  ].join("\n\n");

  const totalItems = emailThread.length + mitigations.length;
  const shownItems = shownEmails.length + shownMit.length;
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, totalItems, shownItems, 0);

  // Step 4: Hints
  const hints = buildHints(report, emailThread, mitigations, hasActiveAppeal, degraded, params);

  return { content: trimmed, hints, pagination };
};
