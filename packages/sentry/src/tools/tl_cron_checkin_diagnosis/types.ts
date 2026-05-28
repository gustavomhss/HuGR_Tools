import type { CronCheckinDiagnosisParams } from "./schema.js";

export type { CronCheckinDiagnosisParams };

export interface MonitorSchedule {
  type: string;
  value: string;
  checkinMargin: number;
  maxRuntime: number;
  timezone: string;
}

export interface MonitorProject {
  id: string;
  slug: string;
  name: string;
  platform: string;
}

export interface MonitorConfig {
  schedule_type: string;
  schedule: [number, string] | string;
  checkin_margin: number | null;
  max_runtime: number | null;
  timezone: string;
}

export interface MonitorResponse {
  id: string;
  slug: string;
  name: string;
  status: string;
  config: MonitorConfig;
  /** @deprecated schedule is inside config in the real API, not at top level */
  schedule?: MonitorSchedule;
  lastCheckIn?: string | null;
  nextCheckIn?: string | null;
  dateCreated: string;
  project: MonitorProject | null;
  environments?: Array<{ name: string; status: string; lastCheckIn: string; nextCheckIn: string }>;
}

export interface CheckinItem {
  id: string;
  checkInId: string;
  status: string;
  duration: number | null;
  dateCreated: string;
  expectedTime: string;
  environment: string;
}

export interface EnvironmentStatusItem {
  name: string;
  status: string;
  lastCheckIn: string | null;
  nextCheckIn: string | null;
  isMissing?: boolean;
}

export interface ProjectResponse {
  id: string;
  slug: string;
  name: string;
  platform: string;
  status: string;
  dateCreated: string;
}

export interface StatusCounts {
  ok: number;
  missed: number;
  error: number;
  timeout: number;
}

export interface CheckinAnalysis {
  statusCounts: StatusCounts;
  latestStatus: string;
  missedDurationMinutes: number | null;
  diagnosis: string;
}

export interface DiagnosisReport {
  monitorId: string;
  monitorSlug: string;
  monitorName: string;
  monitorStatus: string;
  schedule: MonitorSchedule;
  lastCheckIn: string | null;
  nextCheckIn: string | null;
  diagnosis: string;
  latestCheckinStatus: string;
  missedDurationMinutes: number | null;
  statusCounts: StatusCounts;
  recentCheckins: CheckinItem[];
  environments: EnvironmentStatusItem[];
  project: { id: string; slug: string; name: string; platform: string } | null;
}
