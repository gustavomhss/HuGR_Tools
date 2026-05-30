import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import { BotDefenseTuningInput } from "./schema.js";
import type {
  BotDefenseTuningParams,
  BotManagementResult,
  TurnstileWidget,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchBotManagement(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<CloudflareResponse<BotManagementResult>> {
  return ctx.provider.get<BotManagementResult>(`/zones/${zoneId}/bot_management`);
}

async function fetchWidgets(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<TurnstileWidget[]>> {
  return ctx.provider.get<TurnstileWidget[]>(`/accounts/${accountId}/challenges/widgets`);
}

async function fetchWidgetDetail(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  sitekey: string,
): Promise<CloudflareResponse<TurnstileWidget>> {
  return ctx.provider.get<TurnstileWidget>(`/accounts/${accountId}/challenges/widgets/${sitekey}`);
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeTuningRecommendations(
  botConfig: BotManagementResult,
  widgetList: TurnstileWidget[],
  widgetDetail: TurnstileWidget | null,
): string[] {
  const recommendations: string[] = [];

  if (!botConfig.fight_mode && widgetList.some((w) => w.mode === "invisible")) {
    recommendations.push(
      "Enable Bot Fight Mode or upgrade widget mode from invisible to managed — low friction combined with disabled fight mode creates a bot bypass opportunity",
    );
  }

  if (botConfig.sbfm_likely_automated === "allow") {
    recommendations.push(
      "sbfm_likely_automated is set to allow — change to managed_challenge to challenge likely-automated traffic instead of passing it through",
    );
  }

  if (widgetDetail !== null && widgetDetail.mode === "invisible") {
    recommendations.push(
      `Widget "${widgetDetail.name}" uses invisible mode — switch to managed mode on high-value pages to increase friction for sophisticated bots`,
    );
  }

  if (!botConfig.enable_js) {
    recommendations.push(
      "JavaScript detections are disabled — bot score accuracy is reduced; enable enable_js for full detection capability",
    );
  }

  if (!botConfig.auto_update_model) {
    recommendations.push(
      "Auto-update detection model is off — the bot scoring model may become stale; enable auto_update_model for continuous improvement",
    );
  }

  return recommendations;
}

// ─── Format helpers ──────────────────────────────────────────────

function formatBotManagementKV(result: BotManagementResult): string {
  return [
    `JS Detection Enabled: ${result.enable_js}`,
    `Bot Fight Mode: ${result.fight_mode}`,
    `WordPress Optimization: ${result.optimize_wordpress}`,
    `Definitely Automated Action: ${result.sbfm_definitely_automated}`,
    `Likely Automated Action: ${result.sbfm_likely_automated}`,
    `Verified Bots Action: ${result.sbfm_verified_bots}`,
    `Static Resource Protection: ${result.sbfm_static_resource_protection}`,
    `Auto-Update Detection Model: ${result.auto_update_model}`,
    `Suppress Session Score: ${result.suppress_session_score}`,
  ].join("\n");
}

function formatWidgetDetailKV(widget: TurnstileWidget): string {
  return [
    `Sitekey: ${widget.sitekey}`,
    `Widget Name: ${widget.name}`,
    `Challenge Mode: ${widget.mode}`,
    `Domains: ${widget.domains.join(", ")}`,
    `Region: ${widget.region}`,
    `Bot Fight Mode: ${widget.bot_fight_mode ? "Yes" : "No"}`,
    `Clearance Level: ${widget.clearance_level}`,
    `Off-label Use: ${widget.offlabel ? "Yes" : "No"}`,
  ].join("\n");
}

function buildWidgetRows(widgets: TurnstileWidget[], max: number): Record<string, string>[] {
  return widgets.slice(0, max).map((w) => ({
    "Name": w.name,
    "Sitekey": w.sitekey,
    "Mode": w.mode,
    "Domains": w.domains.join(", "),
    "Bot Fight Mode": w.bot_fight_mode ? "Yes" : "No",
    "Clearance Level": w.clearance_level,
  }));
}

function buildContent(
  zoneId: string,
  total: number,
  botConfigKV: string,
  widgetCsv: string,
  widgetDetail: TurnstileWidget | null,
  recommendations: string[],
): string {
  const contextLine = `Bot defense assessment for zone ${zoneId} — ${total} Turnstile widget(s) found`;
  const recList =
    recommendations.length > 0
      ? recommendations.map((r) => `- ${r}`).join("\n")
      : "- No configuration gaps detected";

  const parts: string[] = [
    contextLine,
    `## Bot Management Configuration\n${botConfigKV}`,
    `## Turnstile Widgets\n${total > 0 ? widgetCsv : "(no widgets)"}`,
  ];

  if (widgetDetail) {
    parts.push(`## Widget Detail\n${formatWidgetDetailKV(widgetDetail)}`);
  }

  parts.push(`## Tuning Recommendations\n${recList}`);

  return parts.join("\n\n");
}

function buildHints(
  botConfig: BotManagementResult,
  widgetList: TurnstileWidget[],
  widgetDetail: TurnstileWidget | null,
  recommendations: string[],
  accountId: string,
): string[] {
  const hints: string[] = [
    "Turnstile widget modes: 'managed' = Cloudflare decides whether to show a challenge, 'non-interactive' = passive challenge always shown, 'invisible' = no visible challenge widget rendered",
    "Bot management fight_mode: true enforces bot score-based blocking at the zone level; false allows all traffic through regardless of bot score",
    "sbfm_definitely_automated / sbfm_likely_automated action values: 'block' = drop request, 'managed_challenge' = issue interactive challenge, 'allow' = pass request through",
    "Widget clearance_level values: 'no_clearance', 'jschallenge', 'managed', 'interactive' — controls how long a successful Turnstile solve persists before re-challenging",
  ];

  if (!botConfig.fight_mode) {
    hints.push(
      "Bot Fight Mode is currently disabled — zone-level bot score enforcement is off and bots may pass unchallenged",
    );
  }

  if (widgetList.length === 0) {
    hints.push(
      `No Turnstile widgets found for account ${accountId} — consider deploying widgets on high-value pages to add challenge friction`,
    );
  }

  if (recommendations.length === 0) {
    hints.push(
      "No configuration gaps detected — current bot defense settings appear well-tuned",
    );
  }

  if (widgetDetail !== null && widgetDetail.mode === "invisible") {
    hints.push(
      `Widget '${widgetDetail.name}' uses invisible mode — sophisticated bots may bypass it with no user friction incurred`,
    );
  }

  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const botDefenseTuningHandler = async (
  rawParams: BotDefenseTuningParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as BotDefenseTuningParams;

  // Step 1: Fetch bot management config (CRITICAL — must succeed first)
  const botMgmtResponse = await fetchBotManagement(ctx, params.zone_id);
  if (!botMgmtResponse?.result) throw noDataError("BotManagement", `zone ${params.zone_id}`);
  const botConfig = botMgmtResponse.result;

  // Step 2: Fetch widget list (CRITICAL, sequential after c1)
  const widgetsResponse = await fetchWidgets(ctx, params.account_id);
  const widgetList: TurnstileWidget[] = widgetsResponse?.result ?? [];

  // Step 3: Fetch widget detail (ENRICHMENT — graceful degradation)
  let widgetDetail: TurnstileWidget | null = null;
  if (widgetList.length > 0) {
    const targetSitekey = params.sitekey ?? widgetList[0]!.sitekey;
    try {
      const detailResponse = await fetchWidgetDetail(ctx, params.account_id, targetSitekey);
      widgetDetail = detailResponse?.result ?? null;
    } catch {
      // ENRICHMENT failure — degrade gracefully without widget detail
    }
  }

  // Steps 4–7: Transform
  const botConfigKV = formatBotManagementKV(botConfig);
  const tuningRecommendations = computeTuningRecommendations(botConfig, widgetList, widgetDetail);

  const maxResults = getMaxResults("concise");
  const total = widgetList.length;
  const shownRows = buildWidgetRows(widgetList, maxResults);
  const widgetCsv = formatCSV(
    ["Name", "Sitekey", "Mode", "Domains", "Bot Fight Mode", "Clearance Level"],
    shownRows,
  );

  // Step 8: Assemble output and enforce budget
  const content = buildContent(
    params.zone_id,
    total,
    botConfigKV,
    widgetCsv,
    widgetDetail,
    tuningRecommendations,
  );
  const budget = getTokenBudget("concise", ctx.env);
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, total, shownRows.length, 0,
  );

  // Step 9: Hints
  const hints = buildHints(
    botConfig,
    widgetList,
    widgetDetail,
    tuningRecommendations,
    params.account_id,
  );

  return { content: trimmed, hints, pagination };
};

// Suppress unused import warning
void BotDefenseTuningInput;
