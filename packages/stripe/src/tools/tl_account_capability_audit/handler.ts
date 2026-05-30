import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { AccountCapabilityAuditInput } from "./schema.js";
import type { AccountCapabilityAuditParams } from "./types.js";
import type {
  AccountSummary,
  AccountListResponse,
  AccountDetail,
  ClassifiedAccount,
  Severity,
  SummaryStats,
} from "./types.js";
import { formatCSV } from "../../adapter/stripe-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults, livemodeMixWarning } from "../../adapter/stripe-output.js";
import { noDataError } from "../../adapter/stripe-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchAccounts(
  ctx: ToolContext<StripeClient>,
  params: AccountCapabilityAuditParams,
): Promise<AccountListResponse> {
  const queryParams: Record<string, string> = {};
  queryParams["limit"] = String(params.limit ?? 100);
  if (params.created_after != null) {
    queryParams["created[gte]"] = String(params.created_after);
  }
  if (params.starting_after) queryParams["starting_after"] = params.starting_after;
  if (params.ending_before) queryParams["ending_before"] = params.ending_before;
  return ctx.provider.get<AccountListResponse>("/v1/accounts", queryParams);
}

async function fetchAccountDetail(
  ctx: ToolContext<StripeClient>,
  accountId: string,
): Promise<AccountDetail> {
  return ctx.provider.get<AccountDetail>(`/v1/accounts/${accountId}`, {});
}

// ─── Compute / Derive helpers ────────────────────────────────────

function hasCapabilityGap(account: AccountSummary): boolean {
  if (!account.charges_enabled) return true;
  if (!account.payouts_enabled) return true;
  return Object.values(account.capabilities ?? {}).some((v) => v !== "active");
}

function deriveSeverity(
  disabledReason: string | null,
  currentlyDue: string[],
  pastDue: string[],
  pendingVerification: string[],
): Severity {
  if (disabledReason) return "CRITICAL";
  if (currentlyDue.length > 0 || pastDue.length > 0) return "WARNING";
  if (pendingVerification.length > 0) return "PENDING";
  return "INFO";
}

function buildClassifiedAccount(
  account: AccountSummary,
  detail: AccountDetail | null,
): ClassifiedAccount {
  const requirements = detail
    ? {
        disabled_reason: detail.requirements.disabled_reason,
        currently_due: detail.requirements.currently_due,
        eventually_due: detail.requirements.eventually_due,
        past_due: detail.requirements.past_due ?? [],
        pending_verification: detail.requirements.pending_verification ?? [],
      }
    : {
        disabled_reason: account.requirements.disabled_reason,
        currently_due: account.requirements.currently_due,
        eventually_due: account.requirements.eventually_due,
        past_due: [],
        pending_verification: [],
      };
  const capabilities = detail ? detail.capabilities : account.capabilities;
  const charges_enabled = detail ? detail.charges_enabled : account.charges_enabled;
  const payouts_enabled = detail ? detail.payouts_enabled : account.payouts_enabled;
  const severity = deriveSeverity(
    requirements.disabled_reason,
    requirements.currently_due,
    requirements.past_due,
    requirements.pending_verification,
  );
  return {
    id: account.id,
    email: account.email,
    business_type: account.business_type,
    capabilities,
    charges_enabled,
    payouts_enabled,
    requirements,
    severity,
    enriched: detail !== null,
  };
}

function formatGapTable(shown: ClassifiedAccount[]): string {
  if (shown.length === 0) return "No accounts with capability gaps detected.";
  const headers = [
    "Account ID",
    "Email",
    "Business Type",
    "Severity",
    "Charges Enabled",
    "Payouts Enabled",
    "Disabled Reason",
    "Requirements Due",
  ];
  const rows: Record<string, string>[] = shown.map((a) => {
    const allDue = [...new Set([...a.requirements.currently_due, ...a.requirements.past_due])];
    return {
      "Account ID": a.id,
      "Email": a.email,
      "Business Type": a.business_type,
      "Severity": a.severity,
      "Charges Enabled": String(a.charges_enabled),
      "Payouts Enabled": String(a.payouts_enabled),
      "Disabled Reason": a.requirements.disabled_reason ?? "",
      "Requirements Due": allDue.length > 0 ? allDue.join("; ") : "None",
    };
  });
  return formatCSV(headers, rows);
}

// ─── Handler ─────────────────────────────────────────────────────

export const accountCapabilityAuditHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as AccountCapabilityAuditParams;

  // ── Step 1: Fetch accounts (CRITICAL) ──────────────────────────
  const listResponse = await fetchAccounts(ctx, params);
  if (!listResponse?.data) {
    throw noDataError("Account", "connected accounts list — Stripe returned no data array");
  }
  const allAccounts = listResponse.data;
  const isTruncated = listResponse.has_more;
  const totalScanned = allAccounts.length;

  if (totalScanned === 0) {
    // No connected accounts — return clean report instead of error
    const content = [
      "Auditing 0 connected accounts — no connected accounts found",
      "",
      "## Accounts with Capability Gaps",
      "No connected accounts to audit. This is expected if Stripe Connect is not enabled or no connected accounts have been created.",
      "",
      "## Compliance Summary",
      "Total Scanned: 0",
      "Total with Gaps: 0",
      "Compliant: 0",
    ].join("\n");
    const hints = [
      "No connected accounts found. If you use Stripe Connect, connected accounts will appear here after creation.",
      "To enable Connect, visit https://dashboard.stripe.com/connect.",
    ];
    return { content, hints };
  }

  // ── Step 2 (t2): Filter accounts with capability gaps ──────────
  const gapAccounts = allAccounts.filter(hasCapabilityGap);

  // ── Step 3 (t3): Enrich gap accounts with c2 detail ───────────
  let classifiedAccounts: ClassifiedAccount[] = [];

  if (gapAccounts.length > 0) {
    const detailResults = await Promise.allSettled(
      gapAccounts.map((a) => fetchAccountDetail(ctx, a.id)),
    );
    const enriched = gapAccounts.map((account, i) => {
      const result = detailResults[i];
      const detail = result?.status === "fulfilled" ? result.value : null;
      return buildClassifiedAccount(account, detail);
    });

    // ── Step 4 (t4): Sort by severity DESC ────────────────────
    const SEVERITY_ORDER: Record<string, number> = { CRITICAL: 0, WARNING: 1, PENDING: 2, INFO: 3 };
    classifiedAccounts = [...enriched].sort(
      (a, b) => (SEVERITY_ORDER[a.severity] ?? 4) - (SEVERITY_ORDER[b.severity] ?? 4),
    );
  }

  // ── Step 5 (t5): Aggregate summary stats ──────────────────────
  const stats: SummaryStats = {
    totalScanned,
    totalGaps: classifiedAccounts.length,
    criticalCount: classifiedAccounts.filter((a) => a.severity === "CRITICAL").length,
    warningCount: classifiedAccounts.filter((a) => a.severity === "WARNING").length,
    pendingCount: classifiedAccounts.filter((a) => a.severity === "PENDING").length,
    compliantCount: totalScanned - classifiedAccounts.length,
    isTruncated,
  };

  // ── Step 3: Format output ─────────────────────────────────────
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = classifiedAccounts.length;
  const shown = classifiedAccounts.slice(0, maxResults);

  const contextLine = `Auditing ${totalScanned} connected accounts — ${stats.totalGaps} with capability gaps found`;

  const summaryLines = [
    `Total Scanned: ${stats.totalScanned}`,
    `Total with Gaps: ${stats.totalGaps}`,
    `Critical: ${stats.criticalCount}`,
    `Warning: ${stats.warningCount}`,
    `Pending: ${stats.pendingCount}`,
    `Compliant: ${stats.compliantCount}`,
  ].join("\n");

  const content = [
    contextLine,
    "",
    "## Accounts with Capability Gaps",
    "",
    formatGapTable(shown),
    "",
    "## Compliance Summary",
    "",
    summaryLines,
  ].join("\n");

  const { content: trimmed, pagination } = enforceTokenBudget(
    content,
    budget,
    total,
    shown.length,
    0,
  );

  // ── Step 4: Hints ─────────────────────────────────────────────
  const hints: string[] = [
    "Capability statuses: 'active' = fully enabled, 'inactive' = not enabled, 'pending' = under review by Stripe, 'restricted' = limited due to compliance requirement.",
    "charges_enabled reflects whether the account can process new charges; payouts_enabled reflects whether funds can be paid out to the account's bank.",
    "Requirements in 'past_due' have an associated deadline and may have already triggered account restriction.",
  ];

  if (stats.totalGaps === 0) {
    hints.push(
      `All ${totalScanned} accounts have active capabilities — no compliance action required.`,
    );
  }
  if (stats.criticalCount > 0) {
    hints.push(
      `${stats.criticalCount} accounts are CRITICAL with a disabled_reason — capabilities are already restricted and require immediate remediation.`,
    );
  }
  if (isTruncated) {
    const lastId = allAccounts[allAccounts.length - 1]?.id ?? "";
    hints.push(
      `Scan was limited to ${params.limit ?? 100} accounts. Pass starting_after=${lastId} to retrieve the next page of connected accounts.`,
    );
  }
  const livemodeWarn = livemodeMixWarning(allAccounts as unknown[]);
  if (livemodeWarn) hints.push(livemodeWarn);

  return { content: trimmed, hints, pagination };
};

void AccountCapabilityAuditInput;
