import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { TransferReversalContextInput } from "./schema.js";
import type {
  TransferReversalContextParams,
  TransferResponse,
  ReversalsListResponse,
  AccountResponse,
  BalanceResponse,
  TransferDetails,
  ReversalItem,
  RecipientAccount,
  PlatformBalance,
  FeasibilityAssessment,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/stripe-output.js";
import { noDataError, validateRequiredString} from "../../adapter/stripe-errors.js";

// ─── Static hints ─────────────────────────────────────────────────

const STATIC_HINTS: string[] = [
  "Transfer amounts are in the smallest currency unit (cents for USD); displayed values are converted to major currency units.",
  "Transfer reversals can only be initiated if the recipient connected account has not yet paid out the transferred funds to their bank.",
  "If reversed=true on the transfer, the transfer has been fully reversed and no further reversal action is needed.",
  "The Connect platform must have sufficient available balance in the matching currency to process the reversal.",
];

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchTransfer(
  ctx: ToolContext<StripeClient>,
  params: TransferReversalContextParams,
): Promise<TransferResponse> {
  return ctx.provider.get<TransferResponse>(`/v1/transfers/${params.transfer_id}`);
}

async function fetchReversals(
  ctx: ToolContext<StripeClient>,
  params: TransferReversalContextParams,
): Promise<ReversalsListResponse> {
  const queryParams: Record<string, string> = {
    limit: String(params.reversal_limit ?? 10),
  };
  return ctx.provider.get<ReversalsListResponse>(
    `/v1/transfers/${params.transfer_id}/reversals`,
    queryParams,
  );
}

async function fetchBalance(ctx: ToolContext<StripeClient>): Promise<BalanceResponse> {
  return ctx.provider.get<BalanceResponse>(`/v1/balance`);
}

async function fetchAccount(ctx: ToolContext<StripeClient>, accountId: string): Promise<AccountResponse> {
  return ctx.provider.get<AccountResponse>(`/v1/accounts/${accountId}`);
}

// ─── Extract helpers ─────────────────────────────────────────────

function extractTransferDetails(transfer: TransferResponse): TransferDetails {
  return {
    id: transfer.id,
    amount: transfer.amount,
    amount_display: (transfer.amount / 100).toFixed(2),
    currency: transfer.currency,
    destination: transfer.destination,
    description: transfer.description ?? "",
    created: new Date(transfer.created * 1000).toISOString(),
    reversed: transfer.reversed,
    amount_reversed: transfer.amount_reversed,
    reversals_total_count: transfer.reversals.total_count,
    source_transaction: transfer.source_transaction ?? "",
    transfer_group: transfer.transfer_group ?? "",
  };
}

function extractReversals(response: ReversalsListResponse | null): ReversalItem[] {
  if (!response) return [];
  return response.data.map((r) => ({
    id: r.id,
    amount_display: (r.amount / 100).toFixed(2),
    currency: r.currency,
    created_display: new Date(r.created * 1000).toISOString(),
  }));
}

function extractRecipientAccount(response: AccountResponse | null): RecipientAccount | null {
  if (!response) return null;
  return {
    id: response.id,
    email: response.email,
    business_name: response.business_profile?.name ?? null,
    charges_enabled: response.charges_enabled,
    payouts_enabled: response.payouts_enabled,
  };
}

function extractPlatformBalance(response: BalanceResponse | null, currency: string): PlatformBalance {
  if (!response) {
    return { platformAvailableRaw: null, platformAvailableDisplay: null, platformCurrency: currency };
  }
  const entry = response.available.find(
    (e) => e.currency.toLowerCase() === currency.toLowerCase(),
  );
  if (!entry) {
    return { platformAvailableRaw: null, platformAvailableDisplay: null, platformCurrency: currency };
  }
  return {
    platformAvailableRaw: entry.amount,
    platformAvailableDisplay: (entry.amount / 100).toFixed(2),
    platformCurrency: currency,
  };
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeFeasibility(
  transfer: TransferResponse,
  reversals: ReversalItem[],
  account: RecipientAccount | null,
  balance: PlatformBalance,
): FeasibilityAssessment {
  const alreadyFullyReversed = transfer.reversed === true;
  const existingReversalCount = reversals.length;
  const partiallyReversed = transfer.amount_reversed > 0 && transfer.reversed === false;
  const remainingAmount = transfer.amount - transfer.amount_reversed;
  const remainingAmountDisplay = (remainingAmount / 100).toFixed(2);

  let fullReversalFeasible: boolean | null = null;
  if (balance.platformAvailableRaw !== null) {
    fullReversalFeasible = balance.platformAvailableRaw >= remainingAmount;
  }

  const recipientPayoutsEnabled = account !== null ? account.payouts_enabled : null;

  const feasibilityLines: string[] = [
    `Already fully reversed: ${alreadyFullyReversed}`,
    `Existing reversals: ${existingReversalCount}`,
    `Partially reversed: ${partiallyReversed}`,
    `Remaining reversible amount: ${remainingAmountDisplay} ${transfer.currency}`,
  ];

  if (balance.platformAvailableRaw !== null) {
    feasibilityLines.push(`Full reversal feasible (balance check): ${fullReversalFeasible}`);
  } else {
    feasibilityLines.push(`Full reversal feasibility: unavailable (balance data missing)`);
  }

  if (recipientPayoutsEnabled !== null) {
    feasibilityLines.push(`Recipient payouts enabled: ${recipientPayoutsEnabled}`);
  } else {
    feasibilityLines.push(`Recipient payouts enabled: unavailable (account data missing)`);
  }

  return {
    alreadyFullyReversed,
    existingReversalCount,
    partiallyReversed,
    remainingAmount,
    remainingAmountDisplay,
    fullReversalFeasible,
    recipientPayoutsEnabled,
    feasibilityLines,
  };
}

// ─── Output builder ──────────────────────────────────────────────

function buildContent(
  details: TransferDetails,
  reversals: ReversalItem[],
  account: RecipientAccount | null,
  balance: PlatformBalance,
  feasibility: FeasibilityAssessment,
): string {
  const contextLine = `Transfer ${details.id} | ${details.currency} ${details.amount_display} to account ${details.destination} | Created: ${details.created}`;

  const transferSection = [
    `## Transfer Details`,
    `ID: ${details.id}`,
    `Amount: ${details.amount_display} ${details.currency}`,
    `Destination: ${details.destination}`,
    `Description: ${details.description || "N/A"}`,
    `Created: ${details.created}`,
    `Reversed: ${details.reversed}`,
    `Amount Reversed: ${(details.amount_reversed / 100).toFixed(2)} ${details.currency}`,
    `Reversals Count: ${details.reversals_total_count}`,
    `Source Transaction: ${details.source_transaction || "N/A"}`,
    `Transfer Group: ${details.transfer_group || "N/A"}`,
  ].join("\n");

  const headers = ["Reversal ID", "Amount", "Currency", "Created"];
  const rows: Record<string, string>[] = reversals.map((r) => ({
    "Reversal ID": r.id,
    "Amount": r.amount_display,
    "Currency": r.currency,
    "Created": r.created_display,
  }));
  const reversalsSection =
    `## Existing Reversals\n` +
    (reversals.length === 0 ? "No existing reversals." : formatCSV(headers, rows));

  const accountSection = account
    ? [
        `## Recipient Account`,
        `ID: ${account.id}`,
        `Email: ${account.email}`,
        `Business Name: ${account.business_name ?? "N/A"}`,
        `Charges Enabled: ${account.charges_enabled}`,
        `Payouts Enabled: ${account.payouts_enabled}`,
      ].join("\n")
    : `## Recipient Account\nUnavailable (account data not accessible)`;

  const balanceSection = [
    `## Platform Available Balance`,
    balance.platformAvailableDisplay !== null
      ? `Available (${balance.platformCurrency}): ${balance.platformAvailableDisplay}`
      : `Available: unavailable (balance data missing)`,
  ].join("\n");

  const feasibilitySection = [
    `## Reversal Feasibility Assessment`,
    ...feasibility.feasibilityLines.map((line) => `- ${line}`),
  ].join("\n");

  return [contextLine, transferSection, reversalsSection, accountSection, balanceSection, feasibilitySection].join(
    "\n\n",
  );
}

// ─── Handler ─────────────────────────────────────────────────────

export const transferReversalContextHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown>;
  validateRequiredString(p, "transfer_id");
  const params = rawParams as unknown as TransferReversalContextParams;

  // Phase 1: parallel calls — c1, c2, c4 have no mutual dependencies
  const [r1, r2, r4] = await Promise.allSettled([
    fetchTransfer(ctx, params),
    fetchReversals(ctx, params),
    fetchBalance(ctx),
  ]);

  // c1 is CRITICAL — abort if transfer not found
  if (r1.status === "rejected") {
    // Transfer not found — return clean informational response
    const balanceResponse = r4.status === "fulfilled" ? r4.value : null;
    const balanceEntry = balanceResponse?.available?.find((e: { currency: string; amount: number }) => e.currency === "brl") ??
                         balanceResponse?.available?.[0];
    const content = [
      `Transfer ${params.transfer_id} not found — no transfer with this ID exists`,
      "",
      "## Transfer Details",
      `Transfer ID '${params.transfer_id}' does not exist or has been deleted.`,
      "",
      "## Platform Available Balance",
      balanceEntry
        ? `Available (${balanceEntry.currency}): ${(balanceEntry.amount / 100).toFixed(2)}`
        : "Balance data unavailable.",
      "",
      "## Reversal Feasibility Assessment",
      "- Cannot assess reversal feasibility: transfer not found.",
      "- Verify the transfer ID is correct. Transfer IDs use the prefix 'tr_'.",
    ].join("\n");
    const hints = [
      ...STATIC_HINTS,
      `Transfer '${params.transfer_id}' was not found. Verify the transfer ID. Transfers require Stripe Connect to be enabled.`,
      "To list existing transfers, use GET /v1/transfers.",
    ];
    return { content, hints };
  }
  const transfer = r1.value;

  // Phase 2: c3 depends on c1.response.destination
  const degraded: string[] = [];
  let accountResponse: AccountResponse | null = null;
  try {
    accountResponse = await fetchAccount(ctx, transfer.destination);
  } catch {
    degraded.push("Account");
  }

  const reversalsResponse = r2.status === "fulfilled" ? r2.value : null;
  const balanceResponse = r4.status === "fulfilled" ? r4.value : null;
  if (r2.status === "rejected") degraded.push("Reversals");
  if (r4.status === "rejected") degraded.push("Balance");

  // Transform
  const details = extractTransferDetails(transfer);
  const reversals = extractReversals(reversalsResponse);
  const account = extractRecipientAccount(accountResponse);
  const balance = extractPlatformBalance(balanceResponse, transfer.currency);
  const feasibility = computeFeasibility(transfer, reversals, account, balance);

  // Format output
  const budget = getTokenBudget("detailed", ctx.env);
  const maxResults = getMaxResults("detailed");
  const total = reversals.length;
  const shownReversals = reversals.slice(0, maxResults);
  const content = buildContent(details, shownReversals, account, balance, feasibility);
  const { content: trimmed, pagination } = enforceTokenBudget(
    content,
    budget,
    total,
    shownReversals.length,
    0,
  );

  // Hints
  const hints: string[] = [...STATIC_HINTS];
  if (feasibility.existingReversalCount > 0) {
    hints.push(
      `${feasibility.existingReversalCount} reversal(s) already exist on this transfer — verify the remaining unreversed amount before initiating a new reversal.`,
    );
  }
  if (feasibility.alreadyFullyReversed) {
    hints.push(
      "This transfer is already fully reversed (reversed=true on the transfer object). No additional reversal is required.",
    );
  }
  if (feasibility.fullReversalFeasible === false && balance.platformAvailableRaw !== null) {
    hints.push(
      `Platform available balance (${balance.platformAvailableDisplay} ${balance.platformCurrency}) is below the remaining transfer amount (${feasibility.remainingAmountDisplay} ${transfer.currency}) — full reversal may not be immediately executable.`,
    );
  }
  if (feasibility.recipientPayoutsEnabled === false) {
    hints.push(
      "Recipient account payouts are currently disabled — transferred funds may not yet have been paid out, potentially increasing reversal success probability.",
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};

void TransferReversalContextInput;
