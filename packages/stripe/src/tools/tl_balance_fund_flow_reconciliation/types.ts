import type { BalanceFundFlowReconciliationParams } from "./schema.js";

export type { BalanceFundFlowReconciliationParams };

export interface BalanceAvailableEntry {
  currency: string;
  amount: number;
  source_types?: { card?: number; bank_account?: number };
}

export interface BalancePendingEntry {
  currency: string;
  amount: number;
}

export interface BalanceResponse {
  object: string;
  available: BalanceAvailableEntry[];
  pending: BalancePendingEntry[];
  livemode: boolean;
}

export interface BalanceTxn {
  id: string;
  amount: number;
  currency: string;
  type: string;
  net: number;
  fee: number;
  created: number;
  description: string;
  status: string;
  source: string;
}

export interface Transfer {
  id: string;
  amount: number;
  currency: string;
  destination: string;
  created: number;
  source_transaction: string;
  balance_transaction: string;
  description: string;
}

export interface Payout {
  id: string;
  amount: number;
  currency: string;
  status: string;
  arrival_date: number;
  created: number;
  balance_transaction: string;
  destination: string;
  type: string;
}

export interface BalanceSnapshotEntry {
  currency: string;
  available_amount: number;
  pending_amount: number;
}

export interface FundFlowItem {
  id: string;
  created: number;
  source_type: "balance_txn" | "transfer" | "payout";
  amount: number;
  currency: string;
  type: string;
  net: number | null;
  fee: number | null;
  status: string;
  source: string;
}

export interface ReconciliationSummary {
  currency: string;
  total_balance_movement: number;
  total_net_balance_movement: number;
  total_transferred: number;
  total_paid_out: number;
  total_fees: number;
  net_position: number;
  discrepancy_detected: boolean;
}

export interface TypeBreakdownEntry {
  type: string;
  count: number;
  total_amount: number;
  total_net: number;
  total_fees: number;
}
