import type { SnapshotRestoreValidatorParams } from "./schema.js";

export type { SnapshotRestoreValidatorParams };

export interface SnapshotResponse {
  sandboxId: string;
  status: string;
  createdAt: string;
  size: number;
  templateId: string;
}

export interface SandboxResponse {
  sandboxId: string;
  status: string;
  templateId: string;
  createdAt: string;
  teamId: string;
}

export interface SandboxFile {
  path: string;
  size: number;
  type: string;
}

export interface FilesResponse {
  files: SandboxFile[];
}

export interface SandboxCommand {
  cmdId: string;
  cmd: string;
  status: string;
  exitCode: number;
  createdAt: string;
}

export interface CommandsResponse {
  commands: SandboxCommand[];
}

export interface SnapshotMeta {
  sandboxId: string;
  snapshotStatus: string;
  snapshotCreatedAt: string;
  snapshotSize: number;
  templateId: string;
}

export interface SandboxHealth {
  sandboxStatus: string;
  sandboxCreatedAt: string;
  templateId: string;
  teamId: string;
}

export interface FileSystemState {
  fileList: SandboxFile[];
  fileCount: number;
}

export interface CommandHistory {
  commandList: SandboxCommand[];
  failedCommands: SandboxCommand[];
  failedCommandCount: number;
}

export interface FailureAttribution {
  sandboxId: string;
  failureStage: "capture" | "restore" | "unknown";
  snapshotStatus: string;
  sandboxStatus: string;
  snapshotSizeBytes: number;
  templateId: string;
  fileCount: number;
  failedCommandCount: number;
}
