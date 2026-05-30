import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { SnapshotRestoreValidatorInput } from "./schema.js";
import type {
  SnapshotRestoreValidatorParams,
  SnapshotResponse,
  SandboxResponse,
  FilesResponse,
  CommandsResponse,
  SnapshotMeta,
  SandboxHealth,
  FileSystemState,
  CommandHistory,
  FailureAttribution,
} from "./types.js";
import {
  formatCSV,
  enforceTokenBudget,
  getTokenBudget,
  getMaxResults,
} from "../../adapter/vercel-output.js";
import { validateRequiredString, isVercelFeatureError, featureNotAvailableResult } from "../../adapter/vercel-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchSnapshot(
  ctx: ToolContext<VercelClient>,
  params: SnapshotRestoreValidatorParams,
): Promise<SnapshotResponse> {
  // /v1/sandboxes/{id}/snapshot is POST-only (create snapshot)
  // To GET snapshot info: list via /v1/sandboxes/snapshots then get by ID
  const query: Record<string, string> = {};
  if (params.team_id) query["teamId"] = params.team_id;
  // First, list snapshots — need to find one associated with this sandbox
  try {
    const listResponse = await ctx.provider.get<{ snapshots?: Array<{ id: string; sandboxId?: string; status: string; createdAt: string; size?: number; templateId?: string }> }>(
      `/v1/sandboxes/snapshots`,
      query,
    );
    const snapshots = listResponse.snapshots ?? [];
    // Find the most recent snapshot for this sandbox
    const match = snapshots.find((s) => s.sandboxId === params.sandbox_id) ?? snapshots[0];
    if (match) {
      // Get detailed snapshot info
      const detail = await ctx.provider.get<SnapshotResponse>(
        `/v1/sandboxes/snapshots/${match.id}`,
        query,
      );
      return { ...detail, sandboxId: detail.sandboxId ?? params.sandbox_id };
    }
  } catch {
    // Fallback: return minimal response
  }
  return {
    sandboxId: params.sandbox_id,
    status: "unknown",
    createdAt: "",
    size: 0,
    templateId: "",
  } as SnapshotResponse;
}

async function fetchSandbox(
  ctx: ToolContext<VercelClient>,
  params: SnapshotRestoreValidatorParams,
): Promise<SandboxResponse> {
  const query: Record<string, string> = {};
  if (params.team_id) query["teamId"] = params.team_id;
  return ctx.provider.get<SandboxResponse>(
    `/v1/sandboxes/${params.sandbox_id}`,
    query,
  );
}

async function fetchFiles(
  ctx: ToolContext<VercelClient>,
  params: SnapshotRestoreValidatorParams,
): Promise<FilesResponse> {
  // No /v1/sandboxes/{id}/files GET endpoint — use /v1/sandboxes/{id}/fs/read POST
  const query: Record<string, string> = {};
  if (params.team_id) query["teamId"] = params.team_id;
  try {
    const response = await ctx.provider.post<{ files?: Array<{ path: string; size: number; type: string }> }>(
      `/v1/sandboxes/${params.sandbox_id}/fs/read`,
      { path: "/" },
      query,
    );
    return { files: response.files ?? [] };
  } catch {
    return { files: [] };
  }
}

async function fetchCommands(
  ctx: ToolContext<VercelClient>,
  params: SnapshotRestoreValidatorParams,
): Promise<CommandsResponse> {
  const query: Record<string, string> = {};
  if (params.team_id) query["teamId"] = params.team_id;
  return ctx.provider.get<CommandsResponse>(
    `/v1/sandboxes/${params.sandbox_id}/cmd`,
    query,
  );
}

// ─── Extract helpers ─────────────────────────────────────────────

function extractSnapshotMeta(c1: SnapshotResponse): SnapshotMeta {
  return {
    sandboxId: c1.sandboxId,
    snapshotStatus: c1.status,
    snapshotCreatedAt: c1.createdAt,
    snapshotSize: c1.size ?? 0,
    templateId: c1.templateId,
  };
}

function extractSandboxHealth(c2: SandboxResponse): SandboxHealth {
  return {
    sandboxStatus: c2.status,
    sandboxCreatedAt: c2.createdAt,
    templateId: c2.templateId,
    teamId: c2.teamId,
  };
}

function extractFileSystemState(c3: FilesResponse): FileSystemState {
  const fileList = (c3.files ?? [])
    .slice()
    .sort((a, b) => a.path.localeCompare(b.path));
  return { fileList, fileCount: fileList.length };
}

function extractCommandHistory(c4: CommandsResponse): CommandHistory {
  const commandList = (c4.commands ?? [])
    .slice()
    .sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );
  const failedCommands = commandList.filter(
    (cmd) =>
      cmd.status === "error" ||
      (cmd.exitCode !== null && cmd.exitCode !== 0),
  );
  return { commandList, failedCommands, failedCommandCount: failedCommands.length };
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeFailureAttribution(
  meta: SnapshotMeta,
  health: SandboxHealth,
  fs: FileSystemState,
  history: CommandHistory,
): FailureAttribution {
  let failureStage: "capture" | "restore" | "unknown";
  if (meta.snapshotStatus === "error") {
    failureStage = "capture";
  } else if (health.sandboxStatus === "error" && meta.snapshotStatus === "ok") {
    failureStage = "restore";
  } else {
    failureStage = "unknown";
  }
  return {
    sandboxId: meta.sandboxId,
    failureStage,
    snapshotStatus: meta.snapshotStatus,
    sandboxStatus: health.sandboxStatus,
    snapshotSizeBytes: meta.snapshotSize,
    templateId: meta.templateId,
    fileCount: fs.fileCount,
    failedCommandCount: history.failedCommandCount,
  };
}

// ─── Format helpers ──────────────────────────────────────────────

function buildKVSection(title: string, pairs: [string, string][]): string {
  return `## ${title}\n${pairs.map(([k, v]) => `${k}: ${v}`).join("\n")}`;
}

function buildOutputContent(
  params: SnapshotRestoreValidatorParams,
  attribution: FailureAttribution,
  meta: SnapshotMeta,
  health: SandboxHealth,
  fs: FileSystemState,
  history: CommandHistory,
  maxResults: number,
): { content: string; total: number; shown: number } {
  const contextLine = `Diagnosing restore failure for sandbox ${params.sandbox_id} — failure attributed to ${attribution.failureStage} stage`;

  const attrSection = buildKVSection("Failure Attribution", [
    ["Sandbox ID", attribution.sandboxId],
    ["Failure Stage", attribution.failureStage],
    ["Snapshot Status", attribution.snapshotStatus],
    ["Sandbox Status", attribution.sandboxStatus],
    ["Snapshot Size (bytes)", String(attribution.snapshotSizeBytes)],
    ["Template ID", attribution.templateId],
    ["File Count", String(attribution.fileCount)],
    ["Failed Command Count", String(attribution.failedCommandCount)],
  ]);

  const snapSection = buildKVSection("Snapshot Metadata", [
    ["Sandbox ID", meta.sandboxId],
    ["Status", meta.snapshotStatus],
    ["Created At", meta.snapshotCreatedAt],
    ["Size (bytes)", String(meta.snapshotSize)],
    ["Template ID", meta.templateId],
  ]);

  const healthSection = buildKVSection("Sandbox Health Status", [
    ["Status", health.sandboxStatus],
    ["Created At", health.sandboxCreatedAt],
    ["Template ID", health.templateId],
    ["Team ID", health.teamId],
  ]);

  const shownFiles = fs.fileList.slice(0, maxResults);
  const fileRows: Record<string, string>[] = shownFiles.map((f) => ({
    "Path": f.path,
    "Size (bytes)": String(f.size),
    "Type": f.type,
  }));
  const filesSection = `## File System State\n${
    fileRows.length > 0
      ? formatCSV(["Path", "Size (bytes)", "Type"], fileRows)
      : "(empty)"
  }`;

  const shownCmds = history.commandList.slice(0, maxResults);
  const cmdRows: Record<string, string>[] = shownCmds.map((c) => ({
    "Command": c.cmd,
    "Status": c.status,
    "Exit Code": String(c.exitCode),
    "Created At": c.createdAt,
  }));
  const cmdsSection = `## Command History\n${
    cmdRows.length > 0
      ? formatCSV(["Command", "Status", "Exit Code", "Created At"], cmdRows)
      : "(empty)"
  }`;

  const total = fs.fileCount + history.commandList.length;
  const shown = shownFiles.length + shownCmds.length;
  const content = [
    contextLine,
    attrSection,
    snapSection,
    healthSection,
    filesSection,
    cmdsSection,
  ].join("\n\n");

  return { content, total, shown };
}

// ─── Handler ─────────────────────────────────────────────────────

export const snapshotRestoreValidatorHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<VercelClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as SnapshotRestoreValidatorParams;
  validateRequiredString(params.sandbox_id, "sandbox_id");

  // Step 1: Fetch snapshot (CRITICAL — c1)
  let snapshotResponse: SnapshotResponse;
  try {
    snapshotResponse = await fetchSnapshot(ctx, params);
  } catch (err) {
    const featureMsg = isVercelFeatureError(err);
    if (featureMsg) return featureNotAvailableResult("Snapshot Restore Validator", featureMsg);
    throw err;
  }

  // Step 2: Fetch sandbox health (CRITICAL — c2, depends on c1)
  let sandboxResponse: SandboxResponse;
  try {
    sandboxResponse = await fetchSandbox(ctx, params);
  } catch (err) {
    const featureMsg = isVercelFeatureError(err);
    if (featureMsg) return featureNotAvailableResult("Snapshot Restore Validator", featureMsg);
    throw err;
  }

  // Step 3: Fetch files + commands in parallel (ENRICHMENT — c3, c4)
  const [filesResult, commandsResult] = await Promise.allSettled([
    fetchFiles(ctx, params),
    fetchCommands(ctx, params),
  ]);

  const filesResponse: FilesResponse =
    filesResult.status === "fulfilled" ? filesResult.value : { files: [] };
  const commandsResponse: CommandsResponse =
    commandsResult.status === "fulfilled" ? commandsResult.value : { commands: [] };

  const degraded: string[] = [];
  if (filesResult.status === "rejected") degraded.push("Files");
  if (commandsResult.status === "rejected") degraded.push("Commands");

  // Step 4: Transform
  const snapshotMeta = extractSnapshotMeta(snapshotResponse);
  const sandboxHealth = extractSandboxHealth(sandboxResponse);
  const fileSystemState = extractFileSystemState(filesResponse);
  const commandHistory = extractCommandHistory(commandsResponse);
  const attribution = computeFailureAttribution(
    snapshotMeta, sandboxHealth, fileSystemState, commandHistory,
  );

  // Step 5: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const { content, total, shown } = buildOutputContent(
    params, attribution, snapshotMeta, sandboxHealth, fileSystemState, commandHistory, maxResults,
  );
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shown, 0);

  // Step 6: Hints
  const hints: string[] = [
    "Restore failures attributed to 'capture' stage indicate a corrupt or incomplete snapshot (snapshotStatus=error or snapshotSize=0).",
    "Restore failures attributed to 'restore' stage indicate sandbox spawn failure despite a healthy snapshot.",
    "File system state shows zero files when the sandbox failed to fully hydrate after restore.",
    "Command history is sorted newest-first; failed commands (non-zero exit code or error status) indicate post-restore execution issues.",
  ];

  if (attribution.failureStage === "capture") {
    hints.push(
      "Snapshot captured in error state or has zero bytes — delete the snapshot and re-capture from a running sandbox before attempting restore.",
    );
  }
  if (attribution.failureStage === "restore") {
    hints.push(
      `Snapshot metadata is healthy but sandbox failed to start — retry the restore or check sandbox template ${attribution.templateId} for provisioning issues.`,
    );
  }
  if (attribution.failedCommandCount > 0) {
    hints.push(
      `${attribution.failedCommandCount} commands failed after restore — post-restore state may be inconsistent; review command history for root cause.`,
    );
  }
  if (attribution.fileCount === 0 && attribution.failureStage !== "capture") {
    hints.push(
      "Empty file system detected despite non-capture failure — restore completed partially before file hydration failed.",
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};

void SnapshotRestoreValidatorInput;
