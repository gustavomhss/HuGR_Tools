import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { WebhookHealthInvestigationInput } from "./schema.js";
import type {
  WebhookHealthInvestigationParams,
  AccountResponse,
  AccountContext,
  WebhookEndpointResponse,
  EndpointConfig,
  EventItem,
  EnrichedEvent,
  DeliveryMetrics,
  HealthSummary,
  StripeListResponse,
} from "./types.js";
import { formatCSV } from "../../adapter/stripe-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/stripe-output.js";
import { validateRequiredString } from "../../adapter/stripe-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchAccount(
  ctx: ToolContext<StripeClient>,
  accountId: string,
): Promise<AccountResponse | null> {
  try {
    return await ctx.provider.get<AccountResponse>(`/v1/accounts/${accountId}`, {});
  } catch {
    return null;
  }
}

async function fetchWebhookEndpoints(
  ctx: ToolContext<StripeClient>,
): Promise<StripeListResponse<WebhookEndpointResponse>> {
  return ctx.provider.get<StripeListResponse<WebhookEndpointResponse>>(
    "/v1/webhook_endpoints",
    { limit: "100" },
  );
}

async function fetchWebhookEndpoint(
  ctx: ToolContext<StripeClient>,
  endpointId: string,
): Promise<WebhookEndpointResponse> {
  return ctx.provider.get<WebhookEndpointResponse>(
    `/v1/webhook_endpoints/${endpointId}`,
    {},
  );
}

async function fetchEvents(
  ctx: ToolContext<StripeClient>,
  params: WebhookHealthInvestigationParams,
): Promise<StripeListResponse<EventItem>> {
  const limit = Math.min(params.event_limit ?? 20, 100);
  const createdGte = Math.floor(Date.now() / 1000) - ((params.time_range_hours ?? 24) * 3600);
  return ctx.provider.get<StripeListResponse<EventItem>>("/v1/events", {
    limit: String(limit),
    "created[gte]": String(createdGte),
  });
}

async function fetchEventDetail(
  ctx: ToolContext<StripeClient>,
  eventId: string,
): Promise<EventItem | null> {
  try {
    return await ctx.provider.get<EventItem>(`/v1/events/${eventId}`, {});
  } catch {
    return null;
  }
}

// ─── Derive / Compute helpers ─────────────────────────────────────

function deriveEndpointConfig(endpoint: WebhookEndpointResponse, now: number): EndpointConfig {
  const endpoint_age_days = Math.floor((now - endpoint.created) / 86400);
  const events_scope =
    endpoint.enabled_events.length === 1 && endpoint.enabled_events[0] === "*"
      ? "ALL_EVENTS"
      : endpoint.enabled_events.join(", ");
  return {
    id: endpoint.id,
    url: endpoint.url,
    status: endpoint.status,
    enabled_events: endpoint.enabled_events,
    api_version: endpoint.api_version,
    created: endpoint.created,
    livemode: endpoint.livemode,
    description: endpoint.description ?? null,
    endpoint_age_days,
    events_scope,
  };
}

function filterRelevantEvents(events: EventItem[], enabledEvents: string[]): EventItem[] {
  if (enabledEvents.includes("*")) return events;
  const typeSet = new Set(enabledEvents);
  return events.filter((e) => typeSet.has(e.type));
}

function enrichEvents(
  events: EventItem[],
  c5Details: Map<string, EventItem>,
): EnrichedEvent[] {
  return events.map((e) => {
    const delivery_status = e.pending_webhooks > 0 ? "PENDING" : "DELIVERED";
    const detail = c5Details.get(e.id);
    return {
      id: detail?.id ?? e.id,
      type: detail?.type ?? e.type,
      created: detail?.created ?? e.created,
      pending_webhooks: detail?.pending_webhooks ?? e.pending_webhooks,
      delivery_status,
      request: detail?.request ?? e.request,
    };
  });
}

function computeDeliveryMetrics(events: EnrichedEvent[]): DeliveryMetrics {
  const total_events = events.length;
  const delivered_count = events.filter((e) => e.delivery_status === "DELIVERED").length;
  const pending_count = events.filter((e) => e.delivery_status === "PENDING").length;
  const failure_rate_pct = total_events > 0 ? Math.round((pending_count / total_events) * 100) : 0;
  const pendingTs = events.filter((e) => e.delivery_status === "PENDING").map((e) => e.created);
  const oldest_pending_timestamp = pending_count > 0 ? Math.min(...pendingTs) : null;
  const newest_event_timestamp = total_events > 0 ? Math.max(...events.map((e) => e.created)) : null;
  return { total_events, delivered_count, pending_count, failure_rate_pct, oldest_pending_timestamp, newest_event_timestamp };
}

function aggregateHealthSummary(
  endpointConfig: EndpointConfig,
  endpointsData: StripeListResponse<WebhookEndpointResponse>,
  metrics: DeliveryMetrics,
  accountData: AccountResponse | null,
): HealthSummary {
  const account_context: AccountContext | null = accountData !== null
    ? { id: accountData.id, email: accountData.email, charges_enabled: accountData.charges_enabled, payouts_enabled: accountData.payouts_enabled }
    : null;
  return {
    endpoint_id: endpointConfig.id,
    endpoint_url: endpointConfig.url,
    endpoint_status: endpointConfig.status,
    endpoint_age_days: endpointConfig.endpoint_age_days,
    events_scope: endpointConfig.events_scope,
    api_version: endpointConfig.api_version,
    livemode: endpointConfig.livemode,
    total_endpoints_on_account: endpointsData.data.length,
    total_events_inspected: metrics.total_events,
    delivered_count: metrics.delivered_count,
    pending_count: metrics.pending_count,
    failure_rate_pct: metrics.failure_rate_pct,
    oldest_pending_timestamp: metrics.oldest_pending_timestamp,
    newest_event_timestamp: metrics.newest_event_timestamp,
    account_context,
  };
}

// ─── Output builders ──────────────────────────────────────────────

function buildAccountContextSection(account: AccountContext): string {
  const lines = [
    `Account ID: ${account.id}`,
    `Email: ${account.email}`,
    `Charges Enabled: ${account.charges_enabled}`,
    `Payouts Enabled: ${account.payouts_enabled}`,
  ];
  return `## Account Context\n${lines.join("\n")}`;
}

function buildEndpointConfigSection(config: EndpointConfig): string {
  const lines = [
    `Endpoint ID: ${config.id}`,
    `URL: ${config.url}`,
    `Status: ${config.status}`,
    `API Version: ${config.api_version}`,
    `Events Scope: ${config.events_scope}`,
    `Livemode: ${config.livemode}`,
    `Age (days): ${config.endpoint_age_days}`,
    `Description: ${config.description ?? "none"}`,
  ];
  return `## Endpoint Configuration\n${lines.join("\n")}`;
}

function buildEventDeliveryTable(events: EnrichedEvent[]): string {
  if (events.length === 0) return "## Event Delivery Status\nNo events found in the specified time range.";
  const headers = ["Event ID", "Type", "Created (UTC)", "Delivery Status", "Pending Webhooks"];
  const rows: Record<string, string>[] = events.map((e) => ({
    "Event ID": e.id,
    "Type": e.type,
    "Created (UTC)": new Date(e.created * 1000).toISOString(),
    "Delivery Status": e.delivery_status,
    "Pending Webhooks": String(e.pending_webhooks),
  }));
  return `## Event Delivery Status\n${formatCSV(headers, rows)}`;
}

function buildHealthSummarySection(summary: HealthSummary): string {
  const oldestPending = summary.oldest_pending_timestamp !== null
    ? new Date(summary.oldest_pending_timestamp * 1000).toISOString()
    : "N/A";
  const newestEvent = summary.newest_event_timestamp !== null
    ? new Date(summary.newest_event_timestamp * 1000).toISOString()
    : "N/A";
  const lines = [
    `Total Endpoints on Account: ${summary.total_endpoints_on_account}`,
    `Total Events Inspected: ${summary.total_events_inspected}`,
    `Delivered: ${summary.delivered_count}`,
    `Pending: ${summary.pending_count}`,
    `Failure Rate: ${summary.failure_rate_pct}%`,
    `Oldest Pending: ${oldestPending}`,
    `Newest Event: ${newestEvent}`,
  ];
  return `## Health Summary\n${lines.join("\n")}`;
}

function buildHints(summary: HealthSummary, timeRangeHours: number): string[] {
  const hints: string[] = [
    "Webhook endpoint status values: 'enabled' (active, receiving events) or 'disabled' (inactive, no events delivered).",
    "pending_webhooks > 0 on an event indicates the event has not been successfully delivered to all subscribed endpoints.",
    "Stripe retains events for 30 days. Use time_range_hours to control the inspection window (max meaningful: 720h = 30 days).",
    "enabled_events containing '*' means the endpoint subscribes to all Stripe event types.",
    "The Stripe Events API has no bulk delivery_status filter — this tool uses per-event pending_webhooks to detect delivery failures.",
  ];
  if (summary.pending_count > 0) {
    hints.push(
      `${summary.pending_count} events have pending webhook deliveries — the endpoint at ${summary.endpoint_url} may be unreachable or returning non-2xx responses. Check endpoint URL availability and server response codes.`,
    );
  }
  if (summary.endpoint_status === "disabled") {
    hints.push(
      `Webhook endpoint is currently disabled — no events are being delivered. Re-enable via Stripe Dashboard or PATCH /v1/webhook_endpoints/${summary.endpoint_id} to restore delivery.`,
    );
  }
  if (summary.failure_rate_pct > 50) {
    hints.push(
      `Failure rate is ${summary.failure_rate_pct}% — the majority of events are not being delivered. Escalate to on-call: endpoint ${summary.endpoint_url} appears to be consistently failing.`,
    );
  }
  if (summary.account_context !== null) {
    hints.push(
      `Connected account audit mode: inspecting webhook configuration for account ${summary.account_context.id} (${summary.account_context.email}). charges_enabled=${summary.account_context.charges_enabled}, payouts_enabled=${summary.account_context.payouts_enabled}.`,
    );
  }
  if (summary.total_events_inspected === 0) {
    hints.push(
      `No events found in the last ${timeRangeHours}h matching the endpoint's subscribed event types. Increase time_range_hours or verify the correct event types are subscribed.`,
    );
  }
  return hints;
}

// ─── Handler ──────────────────────────────────────────────────────

export const webhookHealthInvestigationHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown>;
  validateRequiredString(p, "webhook_endpoint_id");
  const params = rawParams as unknown as WebhookHealthInvestigationParams;
  const now = Math.floor(Date.now() / 1000);

  // Step 1: Fetch c1 (optional), c2, c3 in parallel
  const [accountResult, endpointsResult, endpointResult] = await Promise.allSettled([
    params.account_id
      ? fetchAccount(ctx, params.account_id)
      : Promise.resolve<AccountResponse | null>(null),
    fetchWebhookEndpoints(ctx),
    fetchWebhookEndpoint(ctx, params.webhook_endpoint_id),
  ] as [Promise<AccountResponse | null>, Promise<StripeListResponse<WebhookEndpointResponse>>, Promise<WebhookEndpointResponse>]);

  // c3 is CRITICAL — throw on failure
  if (endpointResult.status === "rejected") throw endpointResult.reason as Error;
  // c2 is CRITICAL — throw on failure
  if (endpointsResult.status === "rejected") throw endpointsResult.reason as Error;

  const accountData = accountResult.status === "fulfilled" ? accountResult.value : null;
  const endpointsData = endpointsResult.value;
  const endpointData = endpointResult.value;

  // Step 2: Fetch c4 (CRITICAL) — events in time range
  const eventsResponse = await fetchEvents(ctx, params);
  const c4Data = eventsResponse.data;

  // Step 3: Fetch c5 (ENRICHMENT) — GET_ONE loop for up to 5 pending events
  const pendingForDetail = c4Data.filter((e) => e.pending_webhooks > 0).slice(0, 5);
  const c5Details = new Map<string, EventItem>();
  for (const evt of pendingForDetail) {
    const detail = await fetchEventDetail(ctx, evt.id);
    if (detail !== null) c5Details.set(evt.id, detail);
  }

  // Step 4: Transform (t1–t5)
  const endpointConfig = deriveEndpointConfig(endpointData, now);
  const relevantEvents = filterRelevantEvents(c4Data, endpointConfig.enabled_events);
  const enrichedEvents = enrichEvents(relevantEvents, c5Details);
  const metrics = computeDeliveryMetrics(enrichedEvents);
  const healthSummary = aggregateHealthSummary(endpointConfig, endpointsData, metrics, accountData);

  // Step 5: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = enrichedEvents.length;
  const shown = enrichedEvents.slice(0, maxResults);
  const timeRangeHours = params.time_range_hours ?? 24;

  const contextLine = `Webhook endpoint ${params.webhook_endpoint_id}: ${healthSummary.pending_count} pending deliveries out of ${healthSummary.total_events_inspected} events inspected in the last ${timeRangeHours}h (failure rate: ${healthSummary.failure_rate_pct}%)`;
  const sections: string[] = [];
  if (healthSummary.account_context !== null) {
    sections.push(buildAccountContextSection(healthSummary.account_context));
  }
  sections.push(buildEndpointConfigSection(endpointConfig));
  sections.push(buildEventDeliveryTable(shown));
  sections.push(buildHealthSummarySection(healthSummary));

  const content = `${contextLine}\n\n${sections.join("\n\n")}`;
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shown.length, 0);

  // Step 6: Hints
  const hints = buildHints(healthSummary, timeRangeHours);

  return { content: trimmed, hints, pagination };
};

void WebhookHealthInvestigationInput;
