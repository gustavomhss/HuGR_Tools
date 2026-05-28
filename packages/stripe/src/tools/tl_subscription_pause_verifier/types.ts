import type { SubscriptionPauseVerifierParams } from "./schema.js";

export type { SubscriptionPauseVerifierParams };

export interface SubscriptionResponse {
  id: string;
  object: string;
  status: string;
  customer: string;
  pause_collection: { behavior: string; resumes_at: number | null } | null;
  current_period_start: number;
  current_period_end: number;
  cancel_at_period_end: boolean;
  items: {
    data: Array<{
      id: string;
      price: {
        id: string;
        nickname: string | null;
        unit_amount: number;
        currency: string;
      };
    }>;
  };
}

export interface CustomerIdentity {
  id: string;
  name: string | null;
  email: string;
  currency: string;
  balance: number;
}

export interface VerificationResult {
  isPaused: boolean;
  verificationStatus: "PAUSED" | "NOT_PAUSED";
  pauseBehavior: string | null;
  resumesAt: number | null;
  isIndefinite: boolean;
  statusChanged: boolean;
  currentPeriodEndDate: string;
  resumesAtDate: string | null;
}

export interface SubscriptionItemEnriched {
  itemId: string;
  priceId: string;
  priceNickname: string;
  unitAmount: number;
  currency: string;
}
