import type { SandboxIncidentInspectorParams } from "./schema.js";

export type { SandboxIncidentInspectorParams };

export interface SandboxItem {
  sandboxId: string;
  status: string;
  createdAt: string;
  templateId: string;
  teamId: string;
}

export interface SandboxDetail {
  sandboxId: string;
  status: string;
  createdAt: string;
  templateId: string;
  teamId: string;
}

export interface SandboxCommand {
  cmdId: string;
  cmd: string;
  status: string;
  exitCode: number | null;
  createdAt: string;
}

export interface EnrichedCommand extends SandboxCommand {
  ageSeconds: number;
  hangingVerdict: boolean;
}

export interface SandboxMetrics {
  cpuUsage: number;
  memoryUsage: number;
  diskUsage: number;
  networkIn: number;
  networkOut: number;
}

export interface EnrichedSandbox extends SandboxDetail {
  enrichedCommands: EnrichedCommand[];
}

export interface FleetStats {
  total: number;
  running: number;
  suspended: number;
  stopped: number;
  orphanCandidates: number;
  hangingCommandCount: number;
  cpuUsage?: number;
  memoryUsage?: number;
  diskUsage?: number;
}

export interface FinalReport {
  mode: string;
  fleetStats: FleetStats;
  problematicSandboxes: SandboxItem[];
  enrichedSandbox: EnrichedSandbox | null;
  recommendations: string[];
}
