import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { IntegrationHealthInspectorInput } from "./schema.js";
import type { IntegrationHealthInspectorParams } from "./types.js";
import type {
  OrgResponse,
  OrgContext,
  IntegrationListItem,
  IntegrationDetail,
  EnrichedIntegration,
  DiagnosedIntegration,
} from "./types.js";
import { formatCSV } from "../../adapter/sentry-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/sentry-output.js";
import { noDataError, validateRequiredString } from "../../adapter/sentry-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchOrganizations(ctx: ToolContext<SentryClient>): Promise<OrgResponse[]> {
  return ctx.provider.get<OrgResponse[]>("/organizations/", {});
}

async function fetchIntegrations(
  ctx: ToolContext<SentryClient>,
  params: IntegrationHealthInspectorParams,
): Promise<IntegrationListItem[]> {
  return ctx.provider.get<IntegrationListItem[]>(
    `/organizations/${params.organization_slug}/integrations/`,
    {},
  );
}

async function fetchIntegrationDetail(
  ctx: ToolContext<SentryClient>,
  params: IntegrationHealthInspectorParams,
  integrationId: string,
): Promise<IntegrationDetail> {
  return ctx.provider.get<IntegrationDetail>(
    `/organizations/${params.organization_slug}/integrations/${integrationId}/`,
    {},
  );
}

// ─── Derive helpers ───────────────────────────────────────────────

function buildOrgContext(orgs: OrgResponse[], fallbackSlug: string): OrgContext {
  const org = orgs[0];
  return org
    ? { slug: org.slug, name: org.name, features: org.features }
    : { slug: fallbackSlug, name: fallbackSlug, features: [] };
}

function deriveAuthState(status: string): "healthy" | "degraded" | "unknown" {
  if (status === "active") return "healthy";
  if (status === "disabled" || status === "pending_deletion") return "degraded";
  return "unknown";
}

function deriveRecommendation(authState: "healthy" | "degraded" | "unknown"): string {
  if (authState === "healthy") {
    return "No action required — integration is active and authenticated";
  }
  if (authState === "degraded") {
    return "Re-authorize integration in Sentry Settings > Integrations — authentication was revoked or integration was disabled";
  }
  return "Verify integration setup in Sentry Settings > Integrations — current status is indeterminate";
}

// ─── Handler ──────────────────────────────────────────────────────

export const integrationHealthInspectorHandler = async (
  rawParams: IntegrationHealthInspectorParams,
  ctx: ToolContext<SentryClient>,
): Promise<ToolResult & { pagination?: unknown }> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "organization_slug");
  const params = rawParams as unknown as IntegrationHealthInspectorParams;

  // Step 1a: Fetch c1 + c2 in parallel
  const [r1, r2] = await Promise.allSettled([
    fetchOrganizations(ctx),
    fetchIntegrations(ctx, params),
  ]);

  if (r2.status === "rejected") throw r2.reason as Error;

  const orgs = r1.status === "fulfilled" ? r1.value : [];
  const integrations = r2.value;

  // t1: Extract org context
  const orgContext = buildOrgContext(orgs, params.organization_slug);

  // t2: Filter integrations by provider_name
  const providerKey = params.provider_name?.toLowerCase();
  const filteredIntegrations = providerKey
    ? integrations.filter(i => i.provider.key.toLowerCase() === providerKey)
    : integrations;

  // Resolve integration_id for c3
  const resolvedId = params.integration_id ?? filteredIntegrations[0]?.id;

  // Step 1b: Fetch c3 (ENRICHMENT, depends on c2)
  let detailIntegration: IntegrationDetail | null = null;
  if (resolvedId) {
    try {
      detailIntegration = await fetchIntegrationDetail(ctx, params, resolvedId);
    } catch { /* ENRICHMENT: degrade gracefully on 404/403/500 */ }
  }

  // t3: Enrich filteredIntegrations with c3 detail
  const enriched: EnrichedIntegration[] = detailIntegration
    ? filteredIntegrations.map(i =>
        i.id === detailIntegration!.id
          ? ({ ...i, ...detailIntegration } as EnrichedIntegration)
          : (i as EnrichedIntegration),
      )
    : (filteredIntegrations as EnrichedIntegration[]);

  // t4: Compute authState + recommendation
  const diagnosed: DiagnosedIntegration[] = enriched.map(i => {
    const authState = deriveAuthState(i.status);
    return { ...i, authState, recommendation: deriveRecommendation(authState) };
  });

  // t5: Sort by authState priority asc, then dateCreated desc
  const AUTH_ORDER: Record<string, number> = { degraded: 0, unknown: 1, healthy: 2 };
  const sorted = [...diagnosed].sort((a, b) => {
    const diff = (AUTH_ORDER[a.authState] ?? 3) - (AUTH_ORDER[b.authState] ?? 3);
    return diff !== 0 ? diff : b.dateCreated.localeCompare(a.dateCreated);
  });

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = sorted.length;
  const shown = sorted.slice(0, maxResults);

  // Section 1: Organization Context (KV_PAIRS)
  const orgSection = `## Organization Context\nOrganization: ${orgContext.name}\nSlug: ${orgContext.slug}`;

  // Section 2: Integration Health Status (TABLE)
  const headers = ["Provider", "Name", "Status", "Auth State", "Installed At"];
  const rows: Record<string, string>[] = shown.map(i => ({
    "Provider": i.provider.key,
    "Name": i.name,
    "Status": i.status,
    "Auth State": i.authState,
    "Installed At": i.dateCreated,
  }));
  const tableBody = shown.length > 0 ? formatCSV(headers, rows) : "(no integrations)";
  const tableSection = `## Integration Health Status\n${tableBody}`;

  // Section 3: Recommended Actions (LIST)
  const actionItems = diagnosed
    .filter(i => i.authState !== "healthy")
    .map(i => `- ${i.name} (${i.provider.key}): ${i.recommendation}`);
  const actionsSection = `## Recommended Actions\n${actionItems.length > 0 ? actionItems.join("\n") : "None"}`;

  const providerFilter = params.provider_name ? ` (provider: ${params.provider_name})` : "";
  const contextLine = `Showing ${total} integration(s) for organization '${params.organization_slug}'${providerFilter}`;
  const content = [contextLine, orgSection, tableSection, actionsSection].join("\n\n");

  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shown.length, 0);

  // Step 4: Hints
  const degradedCount = diagnosed.filter(i => i.authState === "degraded").length;
  const hints: string[] = [
    "Integration status values: 'active' = connected and authenticated, 'disabled' = deactivated or authentication revoked, 'pending_deletion' = scheduled for removal",
    "Common provider key values: 'pagerduty', 'jira', 'github', 'slack', 'gitlab', 'bitbucket', 'opsgenie', 'msteams', 'linear'",
  ];
  if (degradedCount > 0) {
    hints.push(
      `${degradedCount} integration(s) have degraded authentication — re-authorization required in Sentry Settings > Integrations`,
    );
  }
  if (filteredIntegrations.length === 0 && params.provider_name) {
    hints.push(
      `No integrations found for provider '${params.provider_name}' — verify the provider key spelling or confirm the integration is installed on this organization`,
    );
  }
  if (filteredIntegrations.length === 0 && !params.provider_name) {
    hints.push(
      `No integrations are installed on organization '${params.organization_slug}' — visit Sentry Settings > Integrations to install a provider`,
    );
  }

  return { content: trimmed, hints, pagination };
};

void IntegrationHealthInspectorInput;
void noDataError;
