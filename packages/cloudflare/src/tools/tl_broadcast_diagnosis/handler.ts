import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import { BroadcastDiagnosisInput } from "./schema.js";
import type {
  BroadcastDiagnosisParams,
  LiveInputState,
  OutputItem,
  OutputHealth,
  RootCauseDiagnosis,
  LiveInputResponse,
  OutputsResponse,
  WebhookResponse,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchLiveInput(
  ctx: ToolContext<CloudflareClient>,
  params: BroadcastDiagnosisParams,
): Promise<CloudflareResponse<LiveInputResponse["result"]>> {
  return ctx.provider.get<LiveInputResponse["result"]>(
    `/accounts/${params.account_id}/stream/live_inputs/${params.live_input_identifier}`,
  );
}

async function fetchOutputs(
  ctx: ToolContext<CloudflareClient>,
  params: BroadcastDiagnosisParams,
): Promise<CloudflareResponse<OutputsResponse["result"]>> {
  return ctx.provider.get<OutputsResponse["result"]>(
    `/accounts/${params.account_id}/stream/live_inputs/${params.live_input_identifier}/outputs`,
  );
}

async function fetchWebhook(
  ctx: ToolContext<CloudflareClient>,
  params: BroadcastDiagnosisParams,
): Promise<CloudflareResponse<WebhookResponse["result"]>> {
  return ctx.provider.get<WebhookResponse["result"]>(
    `/accounts/${params.account_id}/stream/webhook`,
  );
}

// ─── Extract helpers ─────────────────────────────────────────────

function extractLiveInputState(r: LiveInputResponse["result"]): LiveInputState {
  return {
    uid: r.uid,
    name: r.name,
    created: r.created,
    modified: r.modified,
    connectionState: r.status?.current?.state ?? "unknown",
    errorCode: r.status?.current?.errorCode ?? null,
    errorReasonText: r.status?.current?.errorReasonText ?? null,
    rtmpsUrl: r.rtmps?.url ?? "",
  };
}

function maskOutputUrl(rawUrl: string): string {
  const match = rawUrl.match(/^([a-z]+:\/\/[^/]+)/i);
  return match?.[1] ?? rawUrl;
}

function extractOutputList(items: OutputsResponse["result"]): OutputItem[] {
  const list = items ?? [];
  return list.map((item) => ({
    uid: item.uid,
    url: maskOutputUrl(item.url),
    enabled: item.enabled,
    state: item.status?.current?.state ?? "unknown",
    errorCode: item.status?.current?.errorCode ?? null,
    errorReasonText: item.status?.current?.errorReasonText ?? null,
  }));
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeOutputHealth(outputList: OutputItem[]): OutputHealth {
  const failedStates = new Set(["disconnected", "error", "errored"]);
  const connectedOutputs = outputList.filter((o) => o.state === "connected");
  const failedOutputs = outputList.filter((o) => failedStates.has(o.state));
  const unknownOutputs = outputList.filter(
    (o) => o.state !== "connected" && !failedStates.has(o.state),
  );
  const partialFailure = connectedOutputs.length > 0 && failedOutputs.length > 0;
  const totalFailure = failedOutputs.length === outputList.length && outputList.length > 0;
  let healthSummary: string;
  if (totalFailure) {
    healthSummary = "TOTAL_FAILURE";
  } else if (partialFailure) {
    healthSummary = "PARTIAL_FAILURE";
  } else if (failedOutputs.length === 0 && outputList.length > 0) {
    healthSummary = "ALL_HEALTHY";
  } else {
    healthSummary = "NO_OUTPUTS";
  }
  return { connectedOutputs, failedOutputs, unknownOutputs, partialFailure, totalFailure, healthSummary };
}

function deriveRootCause(liveInput: LiveInputState, health: OutputHealth): RootCauseDiagnosis {
  if (liveInput.connectionState === "disconnected" && health.totalFailure) {
    return {
      rootCause: "ENCODER_SIDE",
      recoveryAction: "Restart encoder and re-push RTMP/SRT stream to the live input URL",
    };
  }
  if (liveInput.connectionState === "connected" && health.failedOutputs.length > 0) {
    return {
      rootCause: "CLOUDFLARE_SIDE",
      recoveryAction: "Check output destination credentials and re-enable failed outputs via the Cloudflare dashboard or API",
    };
  }
  if (liveInput.connectionState === "reconnecting") {
    return {
      rootCause: "NETWORK",
      recoveryAction: "Monitor reconnection attempts; if reconnection fails within 60s consider restarting the encoder",
    };
  }
  if (liveInput.connectionState === "connected" && health.healthSummary === "ALL_HEALTHY") {
    return {
      rootCause: "NO_ISSUE_DETECTED",
      recoveryAction: "No action required — broadcast appears healthy",
    };
  }
  return {
    rootCause: "UNDETERMINED",
    recoveryAction: "Inspect errorCode and errorReasonText fields for additional context",
  };
}

// ─── Format helpers ──────────────────────────────────────────────

function buildKvSection(title: string, pairs: Record<string, string>): string {
  const lines = Object.entries(pairs)
    .map(([k, v]) => `${k}: ${v}`)
    .join("\n");
  return `### ${title}\n${lines}`;
}

function buildOutputTableSection(outputs: OutputItem[]): string {
  if (outputs.length === 0) {
    return "### Output Destinations\nNo outputs configured";
  }
  const headers = ["Output ID", "URL", "Enabled", "State", "Error Code", "Error Reason"];
  const rows: Record<string, string>[] = outputs.map((o) => ({
    "Output ID": o.uid,
    "URL": o.url,
    "Enabled": String(o.enabled),
    "State": o.state,
    "Error Code": o.errorCode ?? "",
    "Error Reason": o.errorReasonText ?? "",
  }));
  const csv = formatCSV(headers, rows);
  return `### Output Destinations\n${csv}`;
}

// ─── Handler ─────────────────────────────────────────────────────

export const broadcastDiagnosisHandler = async (
  rawParams: BroadcastDiagnosisParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as BroadcastDiagnosisParams;

  // ── Step 1: Fetch data ──────────────────────────────────────
  const [r1, r2, r3] = await Promise.allSettled([
    fetchLiveInput(ctx, params),
    fetchOutputs(ctx, params),
    fetchWebhook(ctx, params),
  ]);

  if (r1.status === "rejected") throw noDataError("LiveInput", `live input ${params.live_input_identifier}`);
  if (r2.status === "rejected") throw noDataError("LiveInput", `outputs for ${params.live_input_identifier}`);

  const liveInputResult = r1.value.result;
  const outputsResult = r2.value.result;
  const webhookResult = r3.status === "fulfilled" ? r3.value.result : null;

  const degraded: string[] = [];
  if (r3.status === "rejected") degraded.push("Webhook");

  // ── Step 2: Transform ───────────────────────────────────────
  const liveInput = extractLiveInputState(liveInputResult);
  const outputList = extractOutputList(outputsResult);
  const outputHealth = computeOutputHealth(outputList);
  const diagnosis = deriveRootCause(liveInput, outputHealth);
  const webhookUrl = webhookResult?.notificationUrl ?? null;

  // ── Step 3: Format output ───────────────────────────────────
  const maxRows = getMaxResults("concise");
  const shownOutputs = outputList.slice(0, maxRows);

  const section1 = buildKvSection("Live Input Status", {
    "UID": liveInput.uid,
    "Name": liveInput.name,
    "Connection State": liveInput.connectionState,
    "Error Code": liveInput.errorCode ?? "none",
    "Error Reason": liveInput.errorReasonText ?? "none",
    "RTMPS URL": liveInput.rtmpsUrl,
    "Created": liveInput.created,
    "Modified": liveInput.modified,
  });
  const section2 = buildOutputTableSection(shownOutputs);
  const section3 = buildKvSection("Output Health Summary", {
    "Total Outputs": String(outputList.length),
    "Connected": String(outputHealth.connectedOutputs.length),
    "Failed": String(outputHealth.failedOutputs.length),
    "Unknown": String(outputHealth.unknownOutputs.length),
    "Health Summary": outputHealth.healthSummary,
    "Partial Failure": String(outputHealth.partialFailure),
    "Total Failure": String(outputHealth.totalFailure),
  });
  const section4 = buildKvSection("Root Cause Diagnosis", {
    "Root Cause": diagnosis.rootCause,
    "Recovery Action": diagnosis.recoveryAction,
  });
  const section5 = buildKvSection("Webhook Configuration", {
    "Notification URL": webhookUrl ?? "none",
  });

  const contextLine =
    `Broadcast diagnosis for live input ${params.live_input_identifier} — ` +
    `Connection: ${liveInput.connectionState} | ` +
    `Outputs: ${outputHealth.connectedOutputs.length} connected, ` +
    `${outputHealth.failedOutputs.length} failed | ` +
    `Root cause: ${diagnosis.rootCause}`;

  const content = `${contextLine}\n\n${[section1, section2, section3, section4, section5].join("\n\n")}`;

  const budget = getTokenBudget("concise", ctx.env);
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, outputList.length, shownOutputs.length, 0,
  );

  // ── Step 4: Hints ───────────────────────────────────────────
  const hints: string[] = [
    "Live input connection states: connected = actively receiving stream, disconnected = no inbound stream, reconnecting = attempting to re-establish connection",
    "Output states reflect the health of each individual simulcast destination independently from the live input connection state",
    "The webhook endpoint returns the configured notification URL only — historical event payloads are not available via the Stream API",
  ];

  if (liveInput.connectionState === "disconnected" && outputList.length > 0) {
    hints.push(`Live input is disconnected — all ${outputList.length} output destination(s) are likely impacted by the source stream loss`);
  }
  if (diagnosis.rootCause === "ENCODER_SIDE") {
    hints.push("Root cause: encoder-side disconnection. The source stopped pushing to Cloudflare. Recommended: restart encoder and re-push stream");
  }
  if (diagnosis.rootCause === "CLOUDFLARE_SIDE") {
    hints.push(`Root cause: Cloudflare-side output failure. ${outputHealth.failedOutputs.length} of ${outputList.length} output(s) are failing despite an active live input. Recommended: check output credentials and re-enable failed outputs`);
  }
  if (diagnosis.rootCause === "NETWORK") {
    hints.push("Root cause: network instability. Live input is in reconnecting state — monitor for recovery before taking action");
  }
  if (outputHealth.healthSummary === "PARTIAL_FAILURE") {
    hints.push(`${outputHealth.connectedOutputs.length} output(s) are still connected — partial broadcast delivery is active while ${outputHealth.failedOutputs.length} output(s) are down`);
  }
  if (webhookUrl === null) {
    hints.push("No webhook is configured for this account — real-time failure notifications are not enabled");
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};

// Suppress unused import warning — schema is consumed by the tool registration framework
void BroadcastDiagnosisInput;
