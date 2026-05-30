// ─── Imports ─────────────────────────────────────────────────────

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";
import { ResourceSharingAuditInput } from "./schema.js";
import type { ResourceSharingAuditParams } from "./types.js";
import type {
  OrgAccountEntry,
  AccountResult,
  ShareEntry,
  RecipientEntry,
  EnrichedShare,
  EnrichedRecipient,
  RecipientMembership,
  ComplianceResult,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";

void ResourceSharingAuditInput;

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchOrgAccounts(
  ctx: ToolContext<CloudflareClient>,
  organizationId: string,
): Promise<CloudflareResponse<OrgAccountEntry[]>> {
  return ctx.provider.get<OrgAccountEntry[]>(
    `/organizations/${organizationId}/accounts`,
  );
}

async function fetchAccount(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<AccountResult>> {
  return ctx.provider.get<AccountResult>(
    `/accounts/${accountId}`,
  );
}

async function fetchShares(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<ShareEntry[]>> {
  return ctx.provider.get<ShareEntry[]>(
    `/accounts/${accountId}/shares`,
  );
}

async function fetchRecipients(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  shareId: string,
): Promise<CloudflareResponse<RecipientEntry[]>> {
  return ctx.provider.get<RecipientEntry[]>(
    `/accounts/${accountId}/shares/${shareId}/recipients`,
  );
}

// ─── Compute helpers ──────────────────────────────────────────────

function buildAccountShares(
  shareEntries: ShareEntry[],
  accountName: string,
): EnrichedShare[] {
  return [...shareEntries]
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
    .map((s) => ({
      share_id: s.id,
      share_name: s.name,
      status: s.status,
      created_at: s.created_at,
      updated_at: s.updated_at,
      account_name: accountName,
      recipients: [],
    }));
}

function enrichSharesWithRecipients(
  shares: EnrichedShare[],
  recipientsData: RecipientEntry[],
  orgAccountIds: Set<string>,
  shareId: string | undefined,
): EnrichedShare[] {
  if (!shareId) return shares;
  return shares.map((share) => {
    if (share.share_id !== shareId) return share;
    const recipients: EnrichedRecipient[] = recipientsData.map((r) => ({
      id: r.id,
      account_id: r.account_id,
      status: r.status,
      created_at: r.created_at,
      in_org: orgAccountIds.has(r.account_id),
    }));
    return { ...share, recipients };
  });
}

function computeCompliance(
  isSourceInOrg: boolean,
  enrichedShares: EnrichedShare[],
  totalShares: number,
  shareId: string | undefined,
): ComplianceResult {
  const targetShare = enrichedShares.find((s) => s.share_id === shareId);
  const recipientsOutOfOrg = (targetShare?.recipients ?? [])
    .filter((r) => !r.in_org)
    .map((r) => r.account_id);
  return {
    is_source_in_org: isSourceInOrg,
    recipients_out_of_org: recipientsOutOfOrg,
    has_violations: !isSourceInOrg || recipientsOutOfOrg.length > 0,
    violation_count: recipientsOutOfOrg.length + (isSourceInOrg ? 0 : 1),
    total_shares: totalShares,
  };
}

function buildContentSections(
  params: ResourceSharingAuditParams,
  isSourceInOrg: boolean,
  sourceAccountName: string,
  recipientMemberships: RecipientMembership[],
  shownShares: EnrichedShare[],
  totalShares: number,
  complianceResult: ComplianceResult,
): string {
  const membershipRows: Record<string, string>[] = [
    {
      "Account ID": params.account_id,
      "Account Name": sourceAccountName,
      "Role": "source",
      "In Organization": isSourceInOrg ? "Yes" : "No",
    },
    ...recipientMemberships.map((r) => ({
      "Account ID": r.id,
      "Account Name": r.name,
      "Role": "recipient",
      "In Organization": r.in_org ? "Yes" : "No",
    })),
  ];

  const shareRows: Record<string, string>[] = shownShares.map((s) => ({
    "Share ID": s.share_id,
    "Share Name": s.share_name,
    "Status": s.status,
    "Created At": s.created_at,
  }));

  const targetShare = shownShares.find((s) => s.share_id === params.share_id);
  const recipientRows: Record<string, string>[] = (targetShare?.recipients ?? []).map((r) => ({
    "Recipient ID": r.id,
    "Account ID": r.account_id,
    "Status": r.status,
    "In Organization": r.in_org ? "Yes" : "No",
  }));

  const membershipCSV = formatCSV(
    ["Account ID", "Account Name", "Role", "In Organization"],
    membershipRows,
  );
  const sharesCSV = formatCSV(
    ["Share ID", "Share Name", "Status", "Created At"],
    shareRows,
  );
  const recipientsCSV =
    recipientRows.length > 0
      ? formatCSV(
          ["Recipient ID", "Account ID", "Status", "In Organization"],
          recipientRows,
        )
      : "No recipient data available.";

  const complianceLines = [
    `Source In Organization: ${complianceResult.is_source_in_org ? "Yes" : "No"}`,
    `Has Violations: ${complianceResult.has_violations ? "Yes" : "No"}`,
    `Violation Count: ${complianceResult.violation_count}`,
    `Total Shares: ${complianceResult.total_shares}`,
    `Recipients Out of Org: ${complianceResult.recipients_out_of_org.join(", ") || "None"}`,
  ].join("\n");

  const contextLine = `Showing ${shownShares.length} of ${totalShares} shares for account ${params.account_id} in organization ${params.organization_id}`;

  return [
    contextLine,
    "",
    "## Organizational Membership",
    membershipCSV,
    "",
    "## Resource Shares Inventory",
    sharesCSV,
    "",
    "## Recipient Access Status",
    recipientsCSV,
    "",
    "## Compliance Assessment",
    complianceLines,
  ].join("\n");
}

// ─── Handler ──────────────────────────────────────────────────────

export const resourceSharingAuditHandler = async (
  params: ResourceSharingAuditParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {

  // Step 1: Fetch c1 + c2 in parallel (both CRITICAL, no dependencies)
  const [r1, r2] = await Promise.allSettled([
    fetchOrgAccounts(ctx, params.organization_id),
    fetchAccount(ctx, params.account_id),
  ]);
  if (r1.status === "rejected") throw r1.reason as Error;
  if (r2.status === "rejected") throw r2.reason as Error;

  const orgAccountsResp = r1.value;
  const accountResp = r2.value;

  // Step 1b: Fetch c3 (CRITICAL, depends on c1+c2 context)
  const sharesResp = await fetchShares(ctx, params.account_id);

  // t1: Extract org data
  const orgAccountIds = new Set(orgAccountsResp.result.map((a) => a.id));
  const orgAccountMap = new Map(orgAccountsResp.result.map((a) => [a.id, a.name]));

  // t2: Compute membership
  const sourceAccountName = accountResp.result.name;
  const isSourceInOrg = orgAccountIds.has(params.account_id);
  const recipientMemberships: RecipientMembership[] = (params.recipient_account_ids ?? []).map(
    (id) => ({ id, name: orgAccountMap.get(id) ?? "Unknown", in_org: orgAccountIds.has(id) }),
  );

  // t3: Build shares inventory
  const accountShares = buildAccountShares(sharesResp.result, sourceAccountName);

  // c4: Fetch recipients if share_id provided (ENRICHMENT — degrade gracefully on failure)
  const degraded: string[] = [];
  let recipientsData: RecipientEntry[] = [];
  if (params.share_id) {
    const [r4] = await Promise.allSettled([
      fetchRecipients(ctx, params.account_id, params.share_id),
    ]);
    recipientsData = r4.status === "fulfilled" ? (r4.value.result ?? []) : [];
    if (r4.status === "rejected") degraded.push("Recipients");
  }

  // t4: Enrich with recipients
  const enrichedShares = enrichSharesWithRecipients(
    accountShares,
    recipientsData,
    orgAccountIds,
    params.share_id,
  );

  // t5: Compute compliance
  const complianceResult = computeCompliance(
    isSourceInOrg,
    enrichedShares,
    accountShares.length,
    params.share_id,
  );

  // Step 3: Format output with token budget
  const maxShareRows = getMaxResults("concise");
  const totalShares = accountShares.length;
  const shownShares = enrichedShares.slice(0, maxShareRows);

  const content = buildContentSections(
    params,
    isSourceInOrg,
    sourceAccountName,
    recipientMemberships,
    shownShares,
    totalShares,
    complianceResult,
  );

  const budget = getTokenBudget("concise", ctx.env);
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, totalShares, shownShares.length, 0,
  );

  // Step 4: Hints
  const hints: string[] = [
    "Organizational membership is required for valid cross-account resource sharing under organizational boundary policies.",
    "Recipient 'In Organization' field indicates whether the recipient account is a member of the audited organization.",
    "Share status reflects the current activation state of the sharing configuration.",
  ];
  if (complianceResult.has_violations) {
    hints.push(
      `${complianceResult.violation_count} policy violation(s) detected: ${complianceResult.recipients_out_of_org.length} recipient account(s) are outside organizational boundaries.`,
    );
  }
  if (accountShares.length === 0) {
    hints.push(
      `No resource shares found for account ${params.account_id}. No sharing configuration exists to audit.`,
    );
  }
  if (!isSourceInOrg) {
    hints.push(
      `Source account ${params.account_id} is not a member of organization ${params.organization_id}. This sharing configuration violates organizational boundary policy.`,
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};
