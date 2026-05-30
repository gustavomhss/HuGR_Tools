import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { TreasuryProvisioningCheckInput } from "./schema.js";
import type {
  TreasuryProvisioningCheckParams,
  GateResult,
  FaDetails,
  CapabilityItem,
  FcAccount,
  FaListItem,
  RawFaDetail,
  AccountResponse,
  TreasuryCapabilityInfo,
  StripeListResponse,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/stripe-output.js";
import { noDataError, validateRequiredString, isFeatureNotActivatedError, featureNotActivatedResult } from "../../adapter/stripe-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchAccount(
  ctx: ToolContext<StripeClient>,
  params: TreasuryProvisioningCheckParams,
): Promise<AccountResponse> {
  return ctx.provider.get<AccountResponse>(`/v1/accounts/${params.account_id}`, {});
}

async function fetchCapabilities(
  ctx: ToolContext<StripeClient>,
  params: TreasuryProvisioningCheckParams,
): Promise<StripeListResponse<CapabilityItem>> {
  return ctx.provider.get<StripeListResponse<CapabilityItem>>(
    `/v1/accounts/${params.account_id}/capabilities`,
    {},
  );
}

async function fetchFinancialConnections(
  ctx: ToolContext<StripeClient>,
  params: TreasuryProvisioningCheckParams,
): Promise<StripeListResponse<FcAccount>> {
  const qp: Record<string, string> = {
    "account_holder[account]": params.account_id,
    "account_holder[type]": "account",
  };
  return ctx.provider.get<StripeListResponse<FcAccount>>("/v1/financial_connections/accounts", qp);
}

async function fetchTreasuryFinancialAccounts(
  ctx: ToolContext<StripeClient>,
  _params: TreasuryProvisioningCheckParams,
): Promise<StripeListResponse<FaListItem>> {
  return ctx.provider.get<StripeListResponse<FaListItem>>("/v1/treasury/financial_accounts", {});
}

async function fetchTreasuryFinancialAccountDetail(
  ctx: ToolContext<StripeClient>,
  faId: string,
  _params: TreasuryProvisioningCheckParams,
): Promise<RawFaDetail> {
  return ctx.provider.get<RawFaDetail>(`/v1/treasury/financial_accounts/${faId}`, {});
}

// ─── Derive helpers ──────────────────────────────────────────────

function deriveTreasuryCapability(data: CapabilityItem[]): TreasuryCapabilityInfo {
  const match = data.find((cap) => cap.id === "treasury");
  if (!match) return { status: "unrequested", requirements: null };
  return { status: match.status, requirements: match.requirements ?? null };
}

function deriveActiveBankConnections(data: FcAccount[]): FcAccount[] {
  return data.filter((fc) => fc.status === "active");
}

function extractFaDetails(raw: RawFaDetail): FaDetails {
  return {
    id: raw.id,
    status: raw.status,
    inbound_flows_status: raw.features?.inbound_flows?.status ?? "unrequested",
    outbound_payments_status: raw.features?.outbound_payments?.status ?? "unrequested",
    balance_cash_usd: raw.balance?.cash?.usd ?? 0,
  };
}

function computeGateResults(
  cap: TreasuryCapabilityInfo,
  activeConns: FcAccount[],
  faListItem: FaListItem | null,
  faDetails: FaDetails | null,
): GateResult[] {
  return [
    {
      gate: "Treasury Capability",
      status: cap.status === "active" ? "PASS" : "FAIL",
      detail: cap.status,
    },
    {
      gate: "Bank Account Verified",
      status: activeConns.length > 0 ? "PASS" : "FAIL",
      detail: `${activeConns.length} active Financial Connection(s)`,
    },
    {
      gate: "FinancialAccount Active",
      status: faListItem !== null && faDetails !== null && faDetails.status === "open" ? "PASS" : "FAIL",
      detail: faDetails?.status ?? "No FinancialAccount found",
    },
    {
      gate: "InboundTransfer Enabled",
      status: faDetails?.inbound_flows_status === "active" ? "PASS" : "FAIL",
      detail: faDetails?.inbound_flows_status ?? "not configured",
    },
    {
      gate: "OutboundPayment Enabled",
      status: faDetails?.outbound_payments_status === "active" ? "PASS" : "FAIL",
      detail: faDetails?.outbound_payments_status ?? "not configured",
    },
  ];
}

// ─── Output helpers ──────────────────────────────────────────────

function buildGateTable(gateResults: GateResult[]): string {
  const headers = ["Gate", "Status", "Detail"];
  const rows: Record<string, string>[] = gateResults.map((g) => ({
    "Gate": g.gate,
    "Status": g.status,
    "Detail": g.detail,
  }));
  return `## Provisioning Gate Status\n${formatCSV(headers, rows)}`;
}

function buildFaSummary(faDetails: FaDetails | null): string {
  if (!faDetails) {
    return "## FinancialAccount Summary\nNo FinancialAccount found.";
  }
  const lines = [
    `ID: ${faDetails.id}`,
    `Status: ${faDetails.status}`,
    `Inbound Flows: ${faDetails.inbound_flows_status}`,
    `Outbound Payments: ${faDetails.outbound_payments_status}`,
    `Cash Balance (USD): ${(faDetails.balance_cash_usd / 100).toFixed(2)}`,
  ];
  return `## FinancialAccount Summary\n${lines.join("\n")}`;
}

function buildBankConnectionsList(activeConns: FcAccount[]): string {
  if (activeConns.length === 0) {
    return "## Linked Bank Connections\nNo active bank connections found.";
  }
  const items = activeConns.map(
    (fc) => `- ${fc.institution_name} (${fc.subcategory}) [${fc.id}]`,
  );
  return `## Linked Bank Connections\n${items.join("\n")}`;
}

function buildOutput(
  contextLine: string,
  gateResults: GateResult[],
  faDetails: FaDetails | null,
  activeConns: FcAccount[],
): string {
  return [
    contextLine,
    "",
    buildGateTable(gateResults),
    "",
    buildFaSummary(faDetails),
    "",
    buildBankConnectionsList(activeConns),
  ].join("\n");
}

function buildHints(
  gateResults: GateResult[],
  cap: TreasuryCapabilityInfo,
  activeConnCount: number,
  faDetails: FaDetails | null,
  degraded: string[],
): string[] {
  const hints: string[] = [
    "Treasury capability status values: active, inactive, pending, unrequested",
    "FinancialAccount status values: open, closed, restricted",
    "Financial Connections account status values: active, inactive, disconnected",
    "All 5 gates must show PASS before Treasury FinancialAccount provisioning is safe to proceed",
    "Feature status values for inbound_flows and outbound_payments: active, restricted, inactive, pending, unrequested",
  ];
  const failCount = gateResults.filter((g) => g.status === "FAIL").length;
  if (failCount > 0) {
    hints.push(
      `${failCount} gate(s) failed — do not proceed with Treasury provisioning until all 5 gates show PASS`,
    );
  }
  if (cap.status !== "active") {
    hints.push(
      `Treasury capability is not active (current: ${cap.status}) — request activation via Stripe Dashboard under Connected Account settings or via the capabilities API`,
    );
  }
  if (activeConnCount === 0) {
    hints.push(
      "No active Financial Connections found — the connected account must complete bank account verification before provisioning",
    );
  }
  if (faDetails !== null && faDetails.status !== "open") {
    hints.push(
      `FinancialAccount exists but status is ${faDetails.status} — status must be 'open' for gate 3 to pass`,
    );
  }
  const gatesPassed = gateResults.filter((g) => g.status === "PASS").length;
  if (gatesPassed === 5) {
    hints.push(
      "All 5 provisioning gates passed — account is ready for Treasury FinancialAccount activation",
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const treasuryProvisioningCheckHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown>;
  validateRequiredString(p, "account_id");
  const params = rawParams as unknown as TreasuryProvisioningCheckParams;

  // Step 1: Fetch account (CRITICAL — RAISE on error)
  let account: AccountResponse;
  try {
    account = await fetchAccount(ctx, params);
  } catch (err) {
    const activationMsg = isFeatureNotActivatedError(err);
    if (activationMsg) return featureNotActivatedResult("Treasury Provisioning Check", activationMsg);
    throw err;
  }
  if (!account?.id) throw noDataError("Account", params.account_id);

  // Step 2: Parallel fetch c2, c3, c4 (all depend on c1 only)
  const [r2, r3, r4] = await Promise.allSettled([
    fetchCapabilities(ctx, params),
    fetchFinancialConnections(ctx, params),
    fetchTreasuryFinancialAccounts(ctx, params),
  ]);

  const capData = r2.status === "fulfilled" ? r2.value.data : [];
  const fcData = r3.status === "fulfilled" ? r3.value.data : [];
  const faListData = r4.status === "fulfilled" ? r4.value.data : [];
  const degraded: string[] = [];
  if (r2.status === "rejected") degraded.push("Capabilities");
  if (r3.status === "rejected") degraded.push("FinancialConnections");
  if (r4.status === "rejected") degraded.push("TreasuryFinancialAccounts");

  // Step 3: Conditional c5 fetch — only if c4 returned a FinancialAccount
  let faDetails: FaDetails | null = null;
  const firstFaId = faListData[0]?.id;
  if (firstFaId !== undefined) {
    const [r5] = await Promise.allSettled([
      fetchTreasuryFinancialAccountDetail(ctx, firstFaId, params),
    ]);
    const raw = r5.status === "fulfilled" ? r5.value : null;
    faDetails = raw !== null ? extractFaDetails(raw) : null;
    if (r5.status === "rejected") degraded.push("TreasuryFinancialAccountDetail");
  }

  // Step 4: Transform
  const treasuryCap = deriveTreasuryCapability(capData);
  const activeConns = deriveActiveBankConnections(fcData);
  const faListItem = faListData[0] ?? null;
  const gateResults = computeGateResults(treasuryCap, activeConns, faListItem, faDetails);
  const gatesPassed = gateResults.filter((g) => g.status === "PASS").length;

  // Step 5: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = gateResults.length;
  const shown = gateResults.slice(0, maxResults);
  const contextLine = `Treasury provisioning check for ${params.account_id}: ${gatesPassed}/5 gates passed`;
  const content = buildOutput(contextLine, shown, faDetails, activeConns);
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shown.length, 0);

  // Step 6: Hints
  const hints = buildHints(gateResults, treasuryCap, activeConns.length, faDetails, degraded);

  return { content: trimmed, hints, pagination };
};

void TreasuryProvisioningCheckInput;
