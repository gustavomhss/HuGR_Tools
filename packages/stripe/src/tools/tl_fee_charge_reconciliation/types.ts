import type { FeeChargeReconciliationParams } from "./schema.js";

export type { FeeChargeReconciliationParams };

export interface StripeListResponse<T> {
  object: string;
  data: T[];
  has_more: boolean;
}

export interface ApplicationFee {
  id: string;
  amount: number;
  amount_refunded: number;
  currency: string;
  account: string;
  charge: string | null;
  originating_transaction: string | null;
  created: number;
  refunded: boolean;
  refunds: { object: string; data: FeeRefund[]; has_more: boolean };
}

export interface ChargeData {
  id: string;
  amount: number;
  currency: string;
  status: string;
  customer: string | null;
  payment_intent: string | null;
  application_fee_amount: number | null;
  created: number;
}

export interface AccountData {
  id: string;
  email?: string | null;
  business_type?: string | null;
  charges_enabled: boolean;
  payouts_enabled: boolean;
  created: number;
}

export interface FeeRefund {
  id: string;
  amount: number;
  currency: string;
  created: number;
  fee: string;
}

export interface EnrichedFee {
  fee: ApplicationFee;
  matchedCharge: ChargeData | null;
  isGap: boolean;
}

export interface AnnotatedGapFee {
  id: string;
  amount: number;
  amountRefunded: number;
  currency: string;
  account: string;
  chargeRef: string;
  created: number;
  refundStatus: "FULLY_REFUNDED" | "PARTIALLY_REFUNDED" | "UNREFUNDED";
  refunds: FeeRefund[];
}

export interface ReconciliationSummary {
  totalFees: number;
  totalAmount: number;
  totalRefunded: number;
  netRevenue: number;
  gapCount: number;
  gapAmount: number;
  matchedCount: number;
  dominantCurrency: string;
}

export interface SummaryWithAccount extends ReconciliationSummary {
  accountLabel: string;
}

export interface DailyBucket {
  date: string;
  feeCount: number;
  totalAmount: number;
  totalRefunded: number;
  netRevenue: number;
  currency: string;
}
