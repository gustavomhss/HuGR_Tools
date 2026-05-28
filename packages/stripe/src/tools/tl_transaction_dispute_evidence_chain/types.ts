import type { TransactionDisputeEvidenceChainParams } from "./schema.js";

export type { TransactionDisputeEvidenceChainParams };

export interface IssuingDisputeRecord {
  id: string;
  object: string;
  status: string;
  amount: number;
  currency: string;
  transaction: string;
  evidence: {
    reason: string;
    fraudulent?: Record<string, unknown>;
    not_received?: Record<string, unknown>;
    other?: Record<string, unknown>;
  };
  created: number;
  livemode: boolean;
}

export interface IssuingTransactionRecord {
  id: string;
  object: string;
  amount: number;
  currency: string;
  authorization: string;
  card: string;
  cardholder: string;
  merchant_data: {
    name: string;
    category: string;
    city: string;
    country: string;
  };
  type: string;
  created: number;
  livemode: boolean;
}

export interface IssuingAuthorizationRecord {
  id: string;
  object: string;
  status: string;
  amount: number;
  currency: string;
  approved: boolean;
  authorization_method: string;
  card: string;
  cardholder: string;
  merchant_data: {
    name: string;
    category: string;
    city: string;
    country: string;
  };
  created: number;
  livemode: boolean;
}

export interface IssuingDisputeListResponse {
  object: string;
  data: IssuingDisputeRecord[];
  has_more: boolean;
}

export interface TimelineEvent {
  timestamp: number;
  event: string;
  entity: string;
  id: string;
  amount: number;
  currency: string;
  outcome?: string;
  merchant?: string;
  status?: string;
}

export interface ChainSummary {
  chain_integrity: boolean;
  amount_match: boolean | null;
  authorization_outcome: string;
  dispute_age_days: number | null;
  dispute_status: string;
  evidence_reason: string | null;
}
