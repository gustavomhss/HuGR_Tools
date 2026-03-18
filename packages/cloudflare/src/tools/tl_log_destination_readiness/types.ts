import type { LogDestinationReadinessParams } from "./schema.js";

export type { LogDestinationReadinessParams };

export interface RawJob {
  id: number;
  name: string;
  dataset: string;
  destination_conf: string;
  enabled: boolean;
  error_message: string | null;
  last_complete: string | null;
  frequency: string;
}

export interface AccountInfo {
  id: string;
  name: string;
  type: string;
}

export interface ReadinessReport {
  go_no_go: string;
  recommendation: string;
  existing_job_count: number;
  conflict_count: number;
  field_count: number;
  account_name: string;
  account_type: string;
}
