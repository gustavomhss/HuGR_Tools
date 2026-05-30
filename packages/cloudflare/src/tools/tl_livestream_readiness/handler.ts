import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import { LivestreamReadinessInput } from "./schema.js";
import type {
  LivestreamReadinessParams,
  AppItem,
  PresetItem,
  ScoredPreset,
  WebhookItem,
  LivestreamItem,
  WebhookCoverage,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget } from "../../adapter/cloudflare-output.js";
import { noDataError, sanitizeForError } from "../../adapter/cloudflare-errors.js";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";

void LivestreamReadinessInput; // referenced by server registration

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchApps(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<AppItem[]>> {
  return ctx.provider.get<AppItem[]>(`/accounts/${accountId}/realtime/kit/apps`);
}

async function fetchPresets(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  appId: string,
): Promise<CloudflareResponse<PresetItem[]>> {
  return ctx.provider.get<PresetItem[]>(`/accounts/${accountId}/realtime/kit/${appId}/presets`);
}

async function fetchWebhooks(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  appId: string,
): Promise<CloudflareResponse<WebhookItem[]>> {
  return ctx.provider.get<WebhookItem[]>(`/accounts/${accountId}/realtime/kit/${appId}/webhooks`);
}

async function fetchLivestreams(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  appId: string,
): Promise<CloudflareResponse<LivestreamItem[]>> {
  return ctx.provider.get<LivestreamItem[]>(`/accounts/${accountId}/realtime/kit/${appId}/livestreams`);
}

// ─── Transformation helpers ───────────────────────────────────────

function selectApp(apps: AppItem[], requestedAppId?: string): AppItem {
  if (apps.length === 0) throw noDataError("RealtimeKit", "no apps found for this account");
  if (requestedAppId) {
    const found = apps.find((a) => a.app_id === requestedAppId);
    if (!found) throw new Error(`app_id not found: ${sanitizeForError(requestedAppId)}`);
    return found;
  }
  return apps[0]!;
}

function computeScoredPresets(
  presets: PresetItem[],
  qualityRequirements?: string,
): ScoredPreset[] {
  type WithConfig = PresetItem & { video_config: NonNullable<PresetItem["video_config"]> };
  const videoPresets = presets
    .filter((p): p is WithConfig => p.video_config != null)
    .sort((a, b) => b.video_config.bitrate - a.video_config.bitrate);

  if (!qualityRequirements) {
    return videoPresets.map((p) => ({ ...p, best_match: false }));
  }

  const match = qualityRequirements.match(/_(\d+(?:\.\d+)?)mbps$/i);
  const targetKbps = match ? parseFloat(match[1]!) * 1000 : 0;

  const withScores = videoPresets
    .map((p) => ({ preset: p, score: Math.abs(targetKbps - p.video_config.bitrate) }))
    .sort((a, b) => a.score - b.score);

  return withScores.map((item, idx) => ({ ...item.preset, best_match: idx === 0 }));
}

function computeWebhookCoverage(webhooks: WebhookItem[]): WebhookCoverage {
  const requiredEvents = [
    "livestream.started",
    "livestream.ended",
    "meeting.started",
    "meeting.ended",
    "participant.joined",
  ];
  const coveredEvents = new Set(
    webhooks.filter((w) => w.active).flatMap((w) => w.events),
  );
  const missingEvents = requiredEvents.filter((e) => !coveredEvents.has(e));
  return { webhooks, coveredEvents: Array.from(coveredEvents), missingEvents };
}

function filterPastLivestreams(livestreams: LivestreamItem[]): LivestreamItem[] {
  return livestreams
    .filter((ls) => ls.status === "completed" || ls.status === "ended")
    .sort((a, b) => new Date(b.created).getTime() - new Date(a.created).getTime())
    .slice(0, 3);
}

// ─── Output builders ──────────────────────────────────────────────

function buildAppsSection(app: AppItem): string {
  const rows: Record<string, string>[] = [{
    "App ID": app.app_id,
    "App Name": app.app_name,
    "TURN Enabled": String(app.turn_enabled),
    "Created At": app.created_at,
  }];
  const csv = formatCSV(
    ["App ID", "App Name", "TURN Enabled", "Created At"],
    rows,
  );
  return `## Available RealtimeKit Apps\n\n${csv}`;
}

function buildPresetsSection(scoredPresets: ScoredPreset[]): string {
  if (scoredPresets.length === 0) {
    return "## Preset Inventory\n\nNo video-capable presets available.";
  }
  const rows: Record<string, string>[] = scoredPresets.map((p) => ({
    "Preset ID": p.id,
    "Name": p.name,
    "Resolution": p.video_config?.resolution ?? "",
    "Bitrate (kbps)": String(p.video_config?.bitrate ?? ""),
    "Frame Rate (fps)": String(p.video_config?.frame_rate ?? ""),
    "Recommended": p.best_match ? "Yes" : "No",
  }));
  const csv = formatCSV(
    ["Preset ID", "Name", "Resolution", "Bitrate (kbps)", "Frame Rate (fps)", "Recommended"],
    rows,
  );
  return `## Preset Inventory\n\n${csv}`;
}

function buildWebhookGapsSection(missingEvents: string[]): string {
  if (missingEvents.length === 0) {
    return "## Webhook Monitoring Gaps\n\nNo monitoring gaps detected.";
  }
  const list = missingEvents.map((e) => `- ${e}`).join("\n");
  return `## Webhook Monitoring Gaps\n\n${list}`;
}

function buildWebhookSection(coverage: WebhookCoverage): string {
  let table = "## Webhook Coverage\n\n";
  if (coverage.webhooks.length === 0) {
    table += "No webhooks configured.";
  } else {
    const rows: Record<string, string>[] = coverage.webhooks.map((w) => ({
      "Webhook ID": w.id,
      "URL": w.url,
      "Covered Events": w.events.join(", "),
      "Active": String(w.active),
    }));
    table += formatCSV(
      ["Webhook ID", "URL", "Covered Events", "Active"],
      rows,
    );
  }
  return `${table}\n\n${buildWebhookGapsSection(coverage.missingEvents)}`;
}

function buildLivestreamsSection(pastLivestreams: LivestreamItem[]): string {
  if (pastLivestreams.length === 0) {
    return "## Past Livestream References\n\nNo completed livestreams found.";
  }
  const rows: Record<string, string>[] = pastLivestreams.map((ls) => ({
    "Livestream ID": ls.id,
    "Name": ls.name,
    "Status": ls.status,
    "Preset Used": ls.preset_id,
    "Created": ls.created,
    "RTMP Ingest URL": ls.input?.rtmp?.url ?? "",
  }));
  const csv = formatCSV(
    ["Livestream ID", "Name", "Status", "Preset Used", "Created", "RTMP Ingest URL"],
    rows,
  );
  return `## Past Livestream References\n\n${csv}`;
}

// ─── Handler ─────────────────────────────────────────────────────

export const livestreamReadinessHandler = async (
  rawParams: LivestreamReadinessParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as LivestreamReadinessParams;

  // Step 1: Fetch apps (c1 — CRITICAL, sequential)
  const appsResp = await fetchApps(ctx, params.account_id);
  const apps = appsResp.result ?? [];

  // Step 2: Select app (t2)
  const selectedApp = selectApp(apps, params.app_id ?? undefined);
  const appId = selectedApp.app_id;

  // Step 3: Fetch presets (c2 — CRITICAL), webhooks (c3), livestreams (c4) in parallel
  const [r2, r3, r4] = await Promise.allSettled([
    fetchPresets(ctx, params.account_id, appId),
    fetchWebhooks(ctx, params.account_id, appId),
    fetchLivestreams(ctx, params.account_id, appId),
  ]);

  if (r2.status === "rejected") throw noDataError("RealtimeKit Presets", "preset fetch failed");
  const presets = r2.value.result ?? [];

  const degraded: string[] = [];
  const webhooks = r3.status === "fulfilled" ? (r3.value.result ?? []) : [];
  if (r3.status === "rejected") degraded.push("Webhooks");
  const rawLivestreams = r4.status === "fulfilled" ? (r4.value.result ?? []) : [];
  if (r4.status === "rejected") degraded.push("Livestreams");

  // Step 4: Transform (t4-t9)
  const scoredPresets = computeScoredPresets(presets, params.quality_requirements);
  const webhookCoverage = computeWebhookCoverage(webhooks);
  const pastLivestreams = filterPastLivestreams(rawLivestreams);

  // Step 5: Format output
  const eventType = params.event_type ?? "unspecified";
  const contextLine = [
    `Livestream readiness for ${eventType}`,
    `Account: ${params.account_id}`,
    `${apps.length} app(s) surveyed`,
    `${scoredPresets.length} preset(s) evaluated`,
    `${webhookCoverage.missingEvents.length} webhook gap(s) found`,
  ].join(" | ");

  const sections = [
    buildAppsSection(selectedApp),
    buildPresetsSection(scoredPresets),
    buildWebhookSection(webhookCoverage),
    buildLivestreamsSection(pastLivestreams),
  ];

  const fullContent = `${contextLine}\n\n${sections.join("\n\n")}`;
  const budget = getTokenBudget("concise", ctx.env);
  const totalItems = 1 + scoredPresets.length + webhooks.length + pastLivestreams.length;
  const { content: trimmed, pagination } = enforceTokenBudget(
    fullContent, budget, totalItems, totalItems, 0,
  );

  // Step 6: Hints
  const hints: string[] = [
    "Presets define the video encoding configuration (resolution, bitrate, frame rate) applied to the livestream; choose a preset whose bitrate matches your broadcast encoder output.",
    "Webhook events to monitor for full lifecycle coverage: livestream.started, livestream.ended, meeting.started, meeting.ended, participant.joined.",
    "RTMP ingest credentials are generated when creating a livestream session; the selected preset determines the encoder settings the AV team must configure.",
  ];

  if (webhookCoverage.missingEvents.length > 0) {
    hints.push(
      `${webhookCoverage.missingEvents.length} webhook event type(s) lack active subscriber coverage: ${webhookCoverage.missingEvents.join(", ")}. Add webhook endpoints for these events to close the monitoring gaps.`,
    );
  }
  if (pastLivestreams.length === 0) {
    hints.push(
      "No completed livestreams found for this app. No reference configuration is available; review preset documentation and perform a test stream before the event.",
    );
  }
  if (apps.length > 1) {
    hints.push(
      `${apps.length} RealtimeKit apps are available. The recommended app was auto-selected from the first result; verify that the selected app is the correct one for this event.`,
    );
  }
  if (params.quality_requirements && scoredPresets.every((p) => !p.best_match)) {
    hints.push(
      "No preset closely matches the specified quality requirements. Consider creating a custom preset via the RealtimeKit presets API before the event.",
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};
