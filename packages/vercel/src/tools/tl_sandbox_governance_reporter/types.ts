import type { SandboxGovernanceReporterParams } from "./schema.js";

export type { SandboxGovernanceReporterParams };

export interface SandboxRecord {
  sandboxId: string;
  status: string;
  teamId: string;
  createdAt: string;
  templateId: string | null | undefined;
}

export interface SandboxMetrics {
  sandboxId: string;
  cpu: { usagePct: number };
  memory: { usedBytes: number; totalBytes: number };
  uptimeSeconds: number;
}

export interface SandboxTemplate {
  id: string;
  name: string;
  status: string;
  createdAt: string;
}

export interface TemplateGroup {
  templateId: string;
  sandboxIds: string[];
  sandboxCount: number;
  runningCount: number;
  stoppedCount: number;
  errorCount: number;
  oldestCreatedAt: string;
  newestCreatedAt: string;
  avgCpuPct: number | null;
  totalUptimeHours: number | null;
  catalogStatus: string;
  templateName: string | null;
}

export interface FleetSummary {
  totalSandboxes: number;
  totalRunning: number;
  totalStopped: number;
  totalError: number;
  templateGroupCount: number;
  orphanedTemplateCount: number;
  deprecatedTemplateCount: number;
  unavailableComplianceCount: number;
}

export interface SandboxListResponse {
  sandboxes: SandboxRecord[];
  pagination: { hasNext: boolean; nextCursor: string | null };
}

export interface SandboxTemplateListResponse {
  templates: SandboxTemplate[];
}

export interface SandboxUsageRow {
  templateId: string;
  templateName: string;
  catalogStatus: string;
  sandboxCount: string;
  runningCount: string;
  stoppedCount: string;
  errorCount: string;
  avgCpuPct: string;
  totalUptimeHours: string;
}
