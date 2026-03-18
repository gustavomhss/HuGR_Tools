import type { GatewayOperationsAuditParams } from "./schema.js";

export type { GatewayOperationsAuditParams };

export interface CostGroup {
  provider: string;
  model: string;
  requestCount: number;
  sumTokensIn: number;
  sumTokensOut: number;
  totalCost: number;
}

export interface EvaluationWithRate {
  id: string;
  name: string;
  status: string;
  total_logs: number;
  passed_logs: number;
  failed_logs: number;
  pass_rate: number;
  created_at: string;
  dataset_id: string;
}

export interface BillingSummary {
  period_start: string;
  period_end: string;
  total_requests: number;
  total_bytes: number;
  components: Array<{ name: string; quantity: number; unit: string; cost: number }>;
}
