import type { PaymentRecordInspectorParams } from "./schema.js";

export type { PaymentRecordInspectorParams };

// c1 response shape: GET /v1/payment_attempt_records
export interface AttemptRecord {
  id: string;
  object: string;
  payment_record: string;
  status: string;
  created: number;
}

export interface AttemptListResponse {
  object: string;
  url: string;
  has_more: boolean;
  data: AttemptRecord[];
}

// c2 response shape: GET /v1/payment_records/{id}
export interface PaymentRecordDetail {
  id: string;
  object: string;
  amount_requested: { amount: number; currency: string };
  customer_details: { email: string; name: string };
  payment_method_type: string;
  status: string;
  created: number;
  livemode: boolean;
}
