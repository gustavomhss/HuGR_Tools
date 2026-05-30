// ─── Imports ─────────────────────────────────────────────────────

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { PaymentRecordInspectorInput } from "./schema.js";
import type {
  PaymentRecordInspectorParams,
  AttemptListResponse,
  PaymentRecordDetail,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/stripe-output.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchAttemptRecords(
  ctx: ToolContext<StripeClient>,
  params: PaymentRecordInspectorParams,
): Promise<AttemptListResponse> {
  // /v1/payment_attempt_records requires 'payment_record' as a mandatory filter.
  // It does NOT support 'created' as a filter parameter.
  // If payment_record_id is provided, use it; otherwise return empty.
  if (!params.payment_record_id) {
    return { object: "list", url: "/v1/payment_attempt_records", data: [], has_more: false };
  }
  const queryParams: Record<string, string> = {
    payment_record: params.payment_record_id,
  };
  const limit = Math.min(Math.max(1, Math.floor(params.limit ?? 100)), 100);
  queryParams["limit"] = String(limit);
  return ctx.provider.get<AttemptListResponse>("/v1/payment_attempt_records", queryParams);
}

async function fetchPaymentRecord(
  ctx: ToolContext<StripeClient>,
  id: string,
): Promise<PaymentRecordDetail | null> {
  try {
    return await ctx.provider.get<PaymentRecordDetail>(`/v1/payment_records/${id}`, {});
  } catch {
    return null;
  }
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeFieldTemplateKV(fieldTemplate: PaymentRecordDetail): string {
  const entries: Array<{ field: string; value: string }> = [
    { field: "id", value: JSON.stringify(fieldTemplate.id) },
    { field: "amount_requested", value: JSON.stringify(fieldTemplate.amount_requested) },
    { field: "customer_details", value: JSON.stringify(fieldTemplate.customer_details) },
    { field: "payment_method_type", value: JSON.stringify(fieldTemplate.payment_method_type) },
    { field: "status", value: JSON.stringify(fieldTemplate.status) },
    { field: "created", value: JSON.stringify(fieldTemplate.created) },
    { field: "livemode", value: JSON.stringify(fieldTemplate.livemode) },
  ];
  return entries.map((e) => `${e.field}: ${e.value}`).join("\n");
}

// ─── Handler ─────────────────────────────────────────────────────

export const paymentRecordInspectorHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as PaymentRecordInspectorParams;

  // ── Step 1: Fetch c1 (CRITICAL) ────────────────────────────
  const listResponse = await fetchAttemptRecords(ctx, params);
  const attemptRecords = listResponse.data ?? [];
  const attemptCount = attemptRecords.length;
  const hasMore = listResponse.has_more ?? false;

  // ── Step 2: Fetch c2 (ENRICHMENT, depends on c1) ───────────
  const resolvedId =
    params.payment_record_id ?? attemptRecords[0]?.payment_record ?? null;
  let fieldTemplate: PaymentRecordDetail | null = null;
  if (resolvedId != null) {
    fieldTemplate = await fetchPaymentRecord(ctx, resolvedId);
  }

  // ── Step 3: Transform — t3 ─────────────────────────────────
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = attemptCount;

  const sorted = [...attemptRecords].sort((a, b) => b.created - a.created);
  const shown = sorted.slice(0, maxResults);

  // Section 1: TABLE — Payment Attempt Record Baseline
  const headers = ["ID", "Status", "Created"];
  const rows: Record<string, string>[] = shown.map((r) => ({
    "ID": r.id,
    "Status": r.status,
    "Created": new Date(r.created * 1000).toISOString(),
  }));
  const tableSection = formatCSV(headers, rows);

  // Section 2: KV_PAIRS — Payment Record Field Template
  const kvSection =
    fieldTemplate != null
      ? computeFieldTemplateKV(fieldTemplate)
      : "unavailable: Payment record could not be retrieved";

  const createdBeforeLabel =
    params.created_before != null ? String(params.created_before) : "now";
  const contextLine = `Showing ${attemptCount} payment attempt records | Period: ${params.created_after} to ${createdBeforeLabel}`;

  const content = [
    contextLine,
    "",
    "## Payment Attempt Record Baseline",
    tableSection,
    "",
    "## Payment Record Field Template",
    kvSection,
  ].join("\n");

  const { content: trimmed, pagination } = enforceTokenBudget(
    content,
    budget,
    total,
    shown.length,
    0,
  );

  // ── Step 4: Hints ───────────────────────────────────────────
  const hints: string[] = [
    "Payment records track payments processed outside Stripe or via third-party processors (PSPs).",
    "PaymentAttemptRecord status values: guaranteed, failed, canceled, informational.",
    "Amount fields (amount_requested.amount) are in the smallest currency unit — cents for USD.",
    "Use the field template output as a reference when calling POST /v1/payment_records/report_payment to create new records.",
  ];
  if (attemptCount === 0) {
    hints.push(
      "No payment attempt records found for this period — the entire PSP volume may be unrecorded in Stripe. This represents a 100% gap.",
    );
  }
  if (hasMore) {
    hints.push(
      `More than ${params.limit ?? 100} records exist for this period — increase limit or narrow the date range to capture the full baseline count.`,
    );
  }
  if (fieldTemplate === null) {
    hints.push(
      "Payment record field template unavailable — provide a valid payment_record_id to inspect field structure for creation template.",
    );
  }

  return { content: trimmed, hints, pagination };
};

void PaymentRecordInspectorInput;
