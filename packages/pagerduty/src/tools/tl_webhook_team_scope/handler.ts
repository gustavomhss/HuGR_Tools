import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { WebhookTeamScopeInput } from "./schema.js";
import type { WebhookTeamScopeParams } from "./types.js";
import type {
  TeamItem,
  TeamsResponse,
  WebhookSubscription,
  WebhookSubscriptionsResponse,
  ProvisioningDecision,
} from "./types.js";
import { formatCSV } from "../../adapter/pagerduty-output.js";
import {
  enforceTokenBudget,
  getTokenBudget,
  getMaxResults,
} from "../../adapter/pagerduty-output.js";
import { noDataError, validateRequiredString } from "../../adapter/pagerduty-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchTeams(
  ctx: ToolContext<PagerDutyClient>,
  teamName: string,
): Promise<TeamsResponse> {
  return ctx.provider.get<TeamsResponse>("/teams", { query: teamName });
}

async function fetchWebhookSubscriptions(
  ctx: ToolContext<PagerDutyClient>,
  teamId: string,
): Promise<WebhookSubscriptionsResponse> {
  return ctx.provider.get<WebhookSubscriptionsResponse>(
    "/webhook_subscriptions",
    { filter_type: "team_reference", filter_id: teamId },
  );
}

// ─── Compute helpers ──────────────────────────────────────────────

function computeProvisioningDecision(
  webhooks: WebhookSubscription[],
  plannedUrl: string | null,
): ProvisioningDecision {
  const activeCount = webhooks.filter((s) => s.active === true).length;
  const inactiveCount = webhooks.filter((s) => s.active === false).length;

  let decision: string;
  let recommendedId: string | null;

  if (webhooks.length === 0) {
    decision = "CREATE";
    recommendedId = null;
  } else if (activeCount > 0) {
    decision = "REUSE";
    recommendedId = webhooks.find((s) => s.active === true)?.id ?? null;
  } else {
    decision = "REVIEW";
    recommendedId = null;
  }

  const urlConflict =
    plannedUrl !== null && plannedUrl !== ""
      ? webhooks.some((s) => s.delivery_method.url === plannedUrl)
      : false;

  return {
    decision,
    recommendedId,
    activeCount,
    inactiveCount,
    subscriptionCount: webhooks.length,
    urlConflict,
  };
}

function formatTeamMatch(team: TeamItem): string {
  return [
    `Team ID:     ${team.id}`,
    `Team Name:   ${team.name}`,
    `Description: ${team.description}`,
  ].join("\n");
}

function formatProvisioningDecision(pd: ProvisioningDecision): string {
  return [
    `Decision:            ${pd.decision}`,
    `Recommended ID:      ${pd.recommendedId ?? "-"}`,
    `Active Count:        ${pd.activeCount}`,
    `Inactive Count:      ${pd.inactiveCount}`,
    `Total Subscriptions: ${pd.subscriptionCount}`,
    `URL Conflict:        ${pd.urlConflict}`,
  ].join("\n");
}

// ─── Handler ──────────────────────────────────────────────────────

export const webhookTeamScopeHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<PagerDutyClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as WebhookTeamScopeParams;
  validateRequiredString(params.team_name, "team_name");

  // ── Step 1: Fetch teams (c1) ────────────────────────────────
  const teamsResponse = await fetchTeams(ctx, params.team_name);

  // t1: Filter by case-insensitive name match
  const matchedTeam = (teamsResponse.teams ?? []).find(
    (t) => t.name.toLowerCase() === params.team_name.toLowerCase(),
  );

  if (!matchedTeam) {
    throw noDataError("Team", `No team found matching name: ${params.team_name}`);
  }

  // ── Step 2: Fetch webhook subscriptions (c2) ────────────────
  const webhooksResponse = await fetchWebhookSubscriptions(ctx, matchedTeam.id);

  // t2: Extract and client-side filter for safeguard
  const teamWebhooks = (webhooksResponse.webhook_subscriptions ?? []).filter(
    (s) => s.filter.id === matchedTeam.id && s.filter.type === "team_reference",
  );

  // t3: Compute provisioning decision
  const plannedUrl = params.planned_delivery_url !== "" ? params.planned_delivery_url : null;
  const provisioning = computeProvisioningDecision(teamWebhooks, plannedUrl);

  // ── Step 3: Format output ───────────────────────────────────
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = teamWebhooks.length;
  const shown = teamWebhooks.slice(0, maxResults);

  const headers = ["ID", "Delivery URL", "Active", "Created At"];
  const rows: Record<string, string>[] = shown.map((s) => ({
    "ID": s.id,
    "Delivery URL": s.delivery_method.url,
    "Active": String(s.active),
    "Created At": s.created_at,
  }));

  const contextLine = `Webhook scope check for team '${params.team_name}' — ${provisioning.subscriptionCount} existing subscription(s) found, recommendation: ${provisioning.decision}`;

  const tableSection =
    shown.length > 0
      ? formatCSV(headers, rows)
      : "(no existing webhook subscriptions)";

  const content = [
    contextLine,
    "",
    "## Team Match",
    formatTeamMatch(matchedTeam),
    "",
    "## Existing Webhook Subscriptions",
    tableSection,
    "",
    "## Provisioning Recommendation",
    formatProvisioningDecision(provisioning),
  ].join("\n");

  const { content: trimmed, pagination } = enforceTokenBudget(
    content,
    budget,
    total,
    shown.length,
    0,
  );

  // ── Step 4: Hints ───────────────────────────────────────────
  const hints: string[] = [
    "WebhookSubscription filter.type=team_reference scopes event delivery to all services owned by the target team.",
    "A REUSE recommendation indicates an active subscription already exists; confirm the delivery URL matches your pipeline before proceeding.",
    "A REVIEW recommendation means subscriptions exist but all are disabled — reactivate via POST /webhook_subscriptions/{id}/enable rather than creating a duplicate.",
  ];

  if (provisioning.decision === "CREATE") {
    hints.push(
      `No webhook subscriptions found for team '${params.team_name}'. Safe to create a new subscription.`,
    );
  } else if (provisioning.decision === "REUSE") {
    hints.push(
      `${provisioning.activeCount} active webhook subscription(s) already exist for this team. Verify delivery URL before provisioning a new one.`,
    );
  } else if (provisioning.decision === "REVIEW") {
    hints.push(
      `${provisioning.inactiveCount} disabled subscription(s) exist for this team. Use POST /webhook_subscriptions/{id}/enable to reactivate instead of provisioning a duplicate.`,
    );
  }

  if (provisioning.urlConflict) {
    hints.push(
      "Planned delivery URL is already registered for this team. Creating a new subscription would produce a duplicate endpoint.",
    );
  }

  // ── Step 5: Return ──────────────────────────────────────────
  return { content: trimmed, hints, pagination };
};

void WebhookTeamScopeInput;
