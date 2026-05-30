import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { WebhookRegistrationCheckInput } from "./schema.js";
import type {
  WebhookRegistrationCheckParams,
  WebhookItem,
  WebhookDetail,
  RegistrationAssessment,
} from "./types.js";
import { enforceTokenBudget, getTokenBudget } from "../../adapter/vercel-output.js";
import { noDataError, validateRequiredString } from "../../adapter/vercel-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchWebhooks(
  ctx: ToolContext<VercelClient>,
  params: { team_id?: string },
): Promise<WebhookItem[]> {
  const queryParams: Record<string, string> = {};
  if (params.team_id) queryParams["teamId"] = params.team_id;
  const response = await ctx.provider.get<WebhookItem[] | { webhooks?: WebhookItem[] }>("/v1/webhooks", queryParams);
  // API returns flat array [], not { webhooks: [...] }
  if (Array.isArray(response)) return response;
  return (response as { webhooks?: WebhookItem[] }).webhooks ?? [];
}

async function fetchWebhookDetail(ctx: ToolContext<VercelClient>, id: string): Promise<WebhookDetail> {
  return ctx.provider.get<WebhookDetail>(`/v1/webhooks/${id}`);
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeDaysSinceCreation(createdAt: number): number {
  return Math.floor((Date.now() - createdAt) / 86400000);
}

function deriveVerdict(
  registrationFound: boolean,
  hasEvents: boolean,
): RegistrationAssessment["verdict"] {
  if (!registrationFound) return "REGISTRATION_MISSING";
  if (hasEvents) return "REGISTRATION_OK_ESCALATE_RECEIVER";
  return "REGISTRATION_MISCONFIGURED_NO_EVENTS";
}

// ─── Format helpers ──────────────────────────────────────────────

function formatStatus(a: RegistrationAssessment, teamId: string | undefined): string {
  const createdLine =
    a.daysSinceCreation > 0 ? `${a.daysSinceCreation} days ago` : "N/A";
  return [
    `URL: ${a.webhookUrl}`,
    `Registered: ${a.registrationFound ? "Yes" : "No"}`,
    `Webhook ID: ${a.webhookId ?? "N/A"}`,
    `Created: ${createdLine}`,
    `Team: ${teamId ?? "personal account"}`,
  ].join("\n");
}

function formatEventList(events: string[]): string {
  if (events.length === 0) return "(none)";
  return events.map((e) => `- ${e}`).join("\n");
}

function formatVerdict(verdict: RegistrationAssessment["verdict"]): string {
  const actions: Record<string, string> = {
    REGISTRATION_OK_ESCALATE_RECEIVER:
      "Registration is correct. Escalate delivery failures to the team owning the receiver endpoint.",
    REGISTRATION_MISCONFIGURED_NO_EVENTS:
      "Registration exists but has no event subscriptions. Add the required event types to enable delivery.",
    REGISTRATION_MISSING:
      "No webhook registered for this URL. Create the missing registration before investigating the receiver.",
  };
  return [`Verdict: ${verdict}`, `Action: ${actions[verdict] ?? "Unknown verdict."}`].join("\n");
}

// ─── Handler ─────────────────────────────────────────────────────

export const webhookRegistrationCheckHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<VercelClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as WebhookRegistrationCheckParams;
  validateRequiredString(params.webhook_url, "webhook_url");

  // ── Step 1: Fetch — c1 list ─────────────────────────────────
  const webhooks = await fetchWebhooks(ctx, params);
  if (!webhooks || webhooks.length === 0) throw noDataError("Webhook", "list response");

  // ── Step 2: Transform — t1 filter, t2 extract, t3 compute ───
  const matched: WebhookItem | null = webhooks.find((w) => w.url === params.webhook_url) ?? null;

  let assessment: RegistrationAssessment;

  if (!matched) {
    // t1 short-circuit: REGISTRATION_MISSING — skip c2
    assessment = {
      registrationFound: false,
      hasEvents: false,
      eventCount: 0,
      events: [],
      webhookId: null,
      webhookUrl: params.webhook_url,
      createdAt: null,
      daysSinceCreation: 0,
      verdict: "REGISTRATION_MISSING",
    };
  } else {
    // t2: fetch detail — c2 depends on c1
    const detail = await fetchWebhookDetail(ctx, matched.id);
    const daysSinceCreation = computeDaysSinceCreation(detail.createdAt);
    const hasEvents = detail.events.length > 0;

    // t3: compute registration_assessment
    assessment = {
      registrationFound: true,
      hasEvents,
      eventCount: detail.events.length,
      events: detail.events,
      webhookId: detail.id,
      webhookUrl: params.webhook_url,
      createdAt: detail.createdAt,
      daysSinceCreation,
      verdict: deriveVerdict(true, hasEvents),
    };
  }

  // ── Step 3: Format output ───────────────────────────────────
  const budget = getTokenBudget("concise", ctx.env);
  const contextLine = `Webhook registration check for ${params.webhook_url} — ${assessment.eventCount} event subscription${assessment.eventCount === 1 ? "" : "s"} found`;

  const content = [
    contextLine,
    "",
    "## Webhook Registration Status",
    "",
    formatStatus(assessment, params.team_id),
    "",
    "## Event Subscriptions",
    "",
    formatEventList(assessment.events),
    "",
    "## Escalation Verdict",
    "",
    formatVerdict(assessment.verdict),
  ].join("\n");

  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

  // ── Step 4: Hints ───────────────────────────────────────────
  const hints: string[] = [
    "Webhook delivery requires both a valid registration and at least one event subscription in the events array.",
    "Supported event types include deployment.created, deployment.error, domain.created, project.created, and similar platform events.",
    "Vercel does not expose webhook delivery attempt logs via API — check the receiver endpoint's own logs for delivery confirmation after registration is verified.",
  ];

  if (!assessment.registrationFound) {
    hints.push(
      "No webhook registered for this URL — the Vercel registration is missing. Do NOT wake the receiver team; create the missing registration first.",
    );
  }
  if (assessment.registrationFound && !assessment.hasEvents) {
    hints.push(
      "Webhook is registered but has zero event subscriptions — deliveries will never trigger. Add the required event types to the registration.",
    );
  }
  if (assessment.verdict === "REGISTRATION_OK_ESCALATE_RECEIVER") {
    hints.push(
      `Registration looks correct (${assessment.eventCount} events subscribed). The delivery issue is likely on the receiver side — escalate to the team owning the endpoint.`,
    );
  }
  if (assessment.daysSinceCreation > 365) {
    hints.push(
      `Webhook was registered ${assessment.daysSinceCreation} days ago — verify the receiver endpoint is still actively maintained and has not been decommissioned.`,
    );
  }

  // ── Step 5: Return ─────────────────────────────────────────
  return { content: trimmed, hints, pagination };
};

void WebhookRegistrationCheckInput;
