import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type {
  OrgMigrationAssessmentParams,
  OrganizationResult,
  AccountResult,
  AccountDetailResult,
  EntitlementResult,
  MemberResult,
  SubsidiaryConfigRow,
  EntitlementAnalysis,
  MigrationVerification,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchParentOrg(
  ctx: ToolContext<CloudflareClient>,
  orgId: string,
): Promise<CloudflareResponse<OrganizationResult>> {
  return ctx.provider.get<OrganizationResult>(`/organizations/${orgId}`, {});
}

async function fetchOrgAccounts(
  ctx: ToolContext<CloudflareClient>,
  orgId: string,
): Promise<CloudflareResponse<AccountResult[]>> {
  return ctx.provider.get<AccountResult[]>(`/organizations/${orgId}/accounts`, {});
}

async function fetchAccountDetail(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<AccountDetailResult>> {
  return ctx.provider.get<AccountDetailResult>(`/accounts/${accountId}`, {});
}

async function fetchEntitlements(
  ctx: ToolContext<CloudflareClient>,
  tenantId: string,
): Promise<CloudflareResponse<EntitlementResult[]>> {
  return ctx.provider.get<EntitlementResult[]>(`/tenants/${tenantId}/entitlements`, {});
}

async function fetchOrgMembers(
  ctx: ToolContext<CloudflareClient>,
  orgId: string,
): Promise<CloudflareResponse<MemberResult[]>> {
  return ctx.provider.get<MemberResult[]>(`/organizations/${orgId}/members`, {});
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeEntitlementAnalysis(
  preEntitlements: EntitlementResult[],
  postEntitlements: EntitlementResult[],
): EntitlementAnalysis {
  const pre_active_count = preEntitlements.filter(e => e.status === "active").length;
  const post_active_count = postEntitlements.filter(e => e.status === "active").length;
  return {
    pre_total: preEntitlements.length,
    pre_active_count,
    post_total: postEntitlements.length,
    post_active_count,
    entitlement_delta: post_active_count - pre_active_count,
    pre_entitlements: preEntitlements,
    post_entitlements: postEntitlements,
  };
}

function computeMigrationVerification(
  postAccounts: AccountResult[],
  subsidiaryAccountIds: string[],
  postAccountTotal: number,
): MigrationVerification {
  const migrated = postAccounts.filter(a => subsidiaryAccountIds.includes(a.id));
  const accounts_missing = subsidiaryAccountIds.filter(
    id => !postAccounts.some(a => a.id === id),
  );
  return {
    migrated,
    accounts_missing,
    migration_success: accounts_missing.length === 0,
    post_account_total: postAccountTotal,
  };
}

function deriveSubsidiaryConfigs(
  subsidiaryAccountIds: string[],
  accountDetails: Array<CloudflareResponse<AccountDetailResult> | null>,
  sourceAccounts: AccountResult[],
): SubsidiaryConfigRow[] {
  return subsidiaryAccountIds.map((accountId, i) => {
    const detail = accountDetails[i]?.result;
    return {
      account_id: accountId,
      name: detail?.name ?? "",
      type: detail?.type ?? "",
      status: detail?.status ?? "",
      enforce_twofactor: detail?.settings?.enforce_twofactor ?? null,
      present_in_source: sourceAccounts.some(a => a.id === accountId),
    };
  });
}

function buildSubsidiaryTable(configs: SubsidiaryConfigRow[]): string {
  const headers = ["Account ID", "Name", "Type", "Status", "In Source Org", "2FA Enforced"];
  const rows: Record<string, string>[] = configs.map(c => ({
    "Account ID": c.account_id,
    "Name": c.name,
    "Type": c.type,
    "Status": c.status,
    "In Source Org": c.present_in_source ? "Yes" : "No",
    "2FA Enforced": c.enforce_twofactor === null ? "N/A" : c.enforce_twofactor ? "Yes" : "No",
  }));
  return formatCSV(headers, rows);
}

function buildEntitlementTable(entitlements: EntitlementResult[]): string {
  const headers = ["ID", "Status", "Billable Unit", "Allocated By"];
  const rows: Record<string, string>[] = entitlements.map(e => ({
    "ID": e.id,
    "Status": e.status,
    "Billable Unit": e.billable_unit,
    "Allocated By": e.allocated_by,
  }));
  return formatCSV(headers, rows);
}

function buildVerificationTable(
  migrated: AccountResult[],
  accountsMissing: string[],
): string {
  const headers = ["Account ID", "Name", "Type", "Migration Status"];
  const migratedRows: Record<string, string>[] = migrated.map(a => ({
    "Account ID": a.id,
    "Name": a.name,
    "Type": a.type,
    "Migration Status": "Migrated",
  }));
  const missingRows: Record<string, string>[] = accountsMissing.map(id => ({
    "Account ID": id,
    "Name": "",
    "Type": "",
    "Migration Status": "Missing",
  }));
  return formatCSV(headers, [...migratedRows, ...missingRows]);
}

function buildMembersTable(members: Array<{ id: string; email: string; status: string; roles: string }>): string {
  const headers = ["Member ID", "Email", "Status", "Roles"];
  const rows: Record<string, string>[] = members.map(m => ({
    "Member ID": m.id,
    "Email": m.email,
    "Status": m.status,
    "Roles": m.roles,
  }));
  return formatCSV(headers, rows);
}

// ─── Handler ─────────────────────────────────────────────────────

export const orgMigrationAssessmentHandler = async (
  rawParams: OrgMigrationAssessmentParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as OrgMigrationAssessmentParams;

  // ── Step 1: Fetch c1 (CRITICAL) and c2 (CRITICAL) sequentially ──
  const parentOrgResponse = await fetchParentOrg(ctx, params.parent_organization_id);
  const parentOrg = parentOrgResponse.result;
  if (!parentOrg) throw noDataError("Organization", params.parent_organization_id);

  const orgAccountsResponse = await fetchOrgAccounts(ctx, params.parent_organization_id);
  const sourceAccounts: AccountResult[] = orgAccountsResponse.result ?? [];
  const sourceAccountTotal: number = orgAccountsResponse.result_info?.total_count ?? sourceAccounts.length;

  // ── Step 2: Fetch c3 (loop over subsidiary_account_ids) ──────────
  const accountDetailResults: Array<CloudflareResponse<AccountDetailResult> | null> = [];
  for (const accountId of params.subsidiary_account_ids) {
    try {
      const detail = await fetchAccountDetail(ctx, accountId);
      accountDetailResults.push(detail);
    } catch {
      accountDetailResults.push(null);
    }
  }

  // ── Step 3: Fetch c4, c5, c6, c7 in parallel (ENRICHMENT) ───────
  const runPost = !!params.target_organization_id;

  const [r4, r5, r6, r7] = await Promise.allSettled([
    fetchEntitlements(ctx, params.target_tenant_id),
    runPost ? fetchOrgAccounts(ctx, params.target_organization_id) : Promise.resolve({ result: [] as AccountResult[], success: true, errors: [], messages: [] } as CloudflareResponse<AccountResult[]>),
    fetchEntitlements(ctx, params.target_tenant_id),
    runPost ? fetchOrgMembers(ctx, params.target_organization_id) : Promise.resolve({ result: [] as MemberResult[], success: true, errors: [], messages: [] } as CloudflareResponse<MemberResult[]>),
  ]);

  const degraded: string[] = [];
  const preEntitlements: EntitlementResult[] =
    r4.status === "fulfilled" ? (r4.value.result ?? []) : [];
  if (r4.status === "rejected") degraded.push("Entitlements(pre)");

  const postAccountsResp = r5.status === "fulfilled" ? r5.value : { result: [] as AccountResult[], result_info: undefined as { total_count: number } | undefined };
  const postAccounts: AccountResult[] = postAccountsResp.result ?? [];
  const postAccountTotal: number = postAccountsResp.result_info?.total_count ?? postAccounts.length;
  if (r5.status === "rejected") degraded.push("TargetOrgAccounts");

  const postEntitlements: EntitlementResult[] =
    r6.status === "fulfilled" ? (r6.value.result ?? []) : [];
  if (r6.status === "rejected") degraded.push("Entitlements(post)");

  const rawMembers: MemberResult[] =
    r7.status === "fulfilled" ? (r7.value.result ?? []) : [];
  if (r7.status === "rejected") degraded.push("Members");

  // ── Step 4: Transform ────────────────────────────────────────────
  const subsidiaryConfigs = deriveSubsidiaryConfigs(
    params.subsidiary_account_ids,
    accountDetailResults,
    sourceAccounts,
  );

  const entitlementAnalysis = computeEntitlementAnalysis(preEntitlements, postEntitlements);

  const migrationVerification = computeMigrationVerification(
    postAccounts,
    params.subsidiary_account_ids,
    postAccountTotal,
  );

  const members = rawMembers.map(m => ({
    id: m.id,
    email: m.user.email,
    status: m.status,
    roles: m.roles.map(r => r.name).join(", "),
  }));

  const sortedSubsidiaryConfigs = [...subsidiaryConfigs].sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  const sortedMembers = [...members].sort((a, b) => a.email.localeCompare(b.email));

  const assessmentSummary = {
    mode: params.assessment_mode,
    accounts_evaluated: params.subsidiary_account_ids.length,
    migration_success: migrationVerification.migration_success,
    entitlement_delta: entitlementAnalysis.entitlement_delta,
    member_count: sortedMembers.length,
  };

  // ── Step 5: Format output ────────────────────────────────────────
  const maxSubsidiary = getMaxResults("concise");

  const contextLine = `Migration assessment for organization ${params.parent_organization_id}: ${assessmentSummary.accounts_evaluated} accounts evaluated, migration success: ${migrationVerification.migration_success}, entitlement delta: ${entitlementAnalysis.entitlement_delta}`;

  const kvContext = [
    `Parent Org: ${parentOrg.name} (${parentOrg.id})`,
    `Parent Org Status: ${parentOrg.status}`,
    `Source Account Total: ${sourceAccountTotal}`,
    `Assessment Mode: ${params.assessment_mode}`,
    `Accounts Evaluated: ${assessmentSummary.accounts_evaluated}`,
    `Migration Success: ${migrationVerification.migration_success}`,
    `Entitlement Delta: ${entitlementAnalysis.entitlement_delta}`,
    `Member Count: ${assessmentSummary.member_count}`,
  ].join("\n");

  const shownSubsidiary = sortedSubsidiaryConfigs.slice(0, maxSubsidiary);
  const subsidiaryTable = shownSubsidiary.length > 0
    ? buildSubsidiaryTable(shownSubsidiary)
    : "(none)";

  const maxEntitlements = getMaxResults("concise");
  const shownPreEntitlements = preEntitlements.slice(0, maxEntitlements);
  const entitlementTable = shownPreEntitlements.length > 0
    ? buildEntitlementTable(shownPreEntitlements)
    : "(none)";

  const verificationRows = [
    ...migrationVerification.migrated,
  ];
  const maxVerification = getMaxResults("concise");
  const shownVerification = verificationRows.slice(0, maxVerification);
  const verificationTable = (shownVerification.length > 0 || migrationVerification.accounts_missing.length > 0)
    ? buildVerificationTable(shownVerification, migrationVerification.accounts_missing)
    : "(none)";

  const maxMembers = getMaxResults("concise");
  const shownMembers = sortedMembers.slice(0, maxMembers);
  const membersTable = shownMembers.length > 0
    ? buildMembersTable(shownMembers)
    : "(none)";

  const deltaKv = [
    `Pre-Migration Active Entitlements: ${entitlementAnalysis.pre_active_count} / ${entitlementAnalysis.pre_total}`,
    `Post-Migration Active Entitlements: ${entitlementAnalysis.post_active_count} / ${entitlementAnalysis.post_total}`,
    `Entitlement Delta: ${entitlementAnalysis.entitlement_delta}`,
    `Accounts Missing Post-Migration: ${migrationVerification.accounts_missing.length}`,
    `Post Account Total in Target: ${migrationVerification.post_account_total}`,
  ].join("\n");

  const content = [
    `## Migration Assessment Context\n${contextLine}\n\n${kvContext}`,
    `## Subsidiary Account Configurations\nShowing ${shownSubsidiary.length} of ${subsidiaryConfigs.length} subsidiary accounts\n\n${subsidiaryTable}`,
    `## Entitlement Capacity Analysis\nShowing ${shownPreEntitlements.length} of ${preEntitlements.length} pre-migration entitlements\n\n${entitlementTable}`,
    `## Post-Migration Account Verification\n${verificationTable}`,
    `## Member Access Verification\nShowing ${shownMembers.length} of ${sortedMembers.length} members\n\n${membersTable}`,
    `## Migration Delta Summary\n${deltaKv}`,
  ].join("\n\n---\n\n");

  const budget = getTokenBudget("concise", ctx.env);
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, subsidiaryConfigs.length, shownSubsidiary.length, 0,
  );

  // ── Step 6: Hints ────────────────────────────────────────────────
  const hints: string[] = [
    "Organization status values: active, suspended, pending",
    "Entitlement status values: active, inactive, pending",
    "Account migration requires account presence in both source and target organization records to be considered successful",
    "No dry-run capability exists: this tool assesses and verifies but cannot simulate migration outcomes in advance",
  ];

  if (migrationVerification.accounts_missing.length > 0) {
    hints.push(
      `${migrationVerification.accounts_missing.length} accounts not found in target organization after migration — verify migration completed for: ${migrationVerification.accounts_missing.join(", ")}`,
    );
  }

  if (entitlementAnalysis.entitlement_delta < 0) {
    hints.push(
      `Entitlement count decreased by ${Math.abs(entitlementAnalysis.entitlement_delta)} post-migration — verify target tenant capacity is sufficient for migrated accounts`,
    );
  }

  if (sortedSubsidiaryConfigs.some(a => !a.present_in_source)) {
    hints.push(
      "One or more subsidiary accounts are not present in the source organization — verify account IDs before proceeding with migration",
    );
  }

  if (!migrationVerification.migration_success && params.assessment_mode === "post") {
    hints.push(
      "Post-migration verification failed: migration may not be complete or accounts may have been moved to a different organization than target_organization_id",
    );
  }

  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};
