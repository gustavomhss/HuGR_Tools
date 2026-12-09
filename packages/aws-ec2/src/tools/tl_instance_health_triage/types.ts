// Internal types for aws_ec2_instance_health_triage.
import type { Instance, InstanceStatus } from "@aws-sdk/client-ec2";
import type { Point } from "@hugr-datadog/shared/protocol";

export type RootCause =
  | "not_running"
  | "hardware_system"
  | "scheduled_retirement"
  | "guest_os"
  | "ebs_storage"
  | "cpu_credit_exhaustion"
  | "resource_saturation"
  | "network"
  | "none";

export type Verdict = "healthy" | "at_risk" | "degraded" | "impaired" | "not_running" | "inconclusive";

/** CloudWatch series keyed by query id (cpu_avg, sc_sys, …). */
export type SeriesMap = Partial<Record<CwMetricId | DdMetricId, Point[]>>;

export type CwMetricId =
  | "cpu_avg"
  | "cpu_max"
  | "sc_sys"
  | "sc_inst"
  | "sc_ebs"
  | "net_in"
  | "net_out"
  | "credit_balance"
  | "surplus_charged"
  | "ebs_io_balance"
  | "ebs_byte_balance";

export type DdMetricId = "dd_cpu_user" | "dd_cpu_iowait" | "dd_cpu_stolen" | "dd_mem_usable" | "dd_disk_in_use" | "dd_load_norm";

export interface DdMonitor {
  id: number;
  name: string;
  overall_state: string;
  overall_state_modified?: string;
}

export interface DdEvent {
  title: string;
  date_happened: number;
  alert_type?: string;
}

export interface Evidence {
  cause: RootCause;
  weight: number;
  source: string;
  signal: string;
  detail: string;
}

export interface CauseScore {
  cause: RootCause;
  score: number;
  sources: string[];
  evidence: string[];
}

export interface TriageInputs {
  instance?: Instance;
  status?: InstanceStatus | null;
  cw?: SeriesMap;
  dd?: SeriesMap;
  monitors?: DdMonitor[];
  events?: DdEvent[];
  burstable: boolean;
  baseline: Record<string, number> | null;
}

export interface TriageFindings {
  instance: {
    id: string;
    type: string | null;
    state: string | null;
    state_reason: string | null;
    az: string | null;
    launch_time: string | null;
    burstable: boolean;
  };
  root_cause: RootCause;
  causes: CauseScore[];
  status_checks: { system: string; instance: string; ebs: string; details: string[] };
  scheduled_events: Array<{ code: string; not_before: string | null; description: string }>;
  metrics: Record<string, number | null>;
  datadog: { monitors_alerting: string[]; events_in_window: number; agent_reporting: boolean | null };
}
