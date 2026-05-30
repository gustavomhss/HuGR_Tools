import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import { AlertPolicyAuditInput } from "./schema.js";
import type {
  AlertPolicyAuditParams,
  AccountResult,
  PolicyResult,
  WebhookDestination,
  PagerDutyDestination,
  HistoryEvent,
  EnrichedPolicy,
  EnrichedWebhookMechanism,
  EnrichedPagerDutyMechanism,
  PerAccountData,
  CoverageMatrixRow,
  BrokenDestinationRow,
  SilentFailureRecord,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";

void AlertPolicyAuditInput;

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchAccounts(
  ctx: ToolContext<CloudflareClient>,
): Promise<CloudflareResponse<AccountResult[]>> {
  return ctx.provider.get<AccountResult[]>("/accounts", { page: "1", per_page: "50" });
}

async function fetchPolicies(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<PolicyResult[]>> {
  return ctx.provider.get<PolicyResult[]>(`/accounts/${accountId}/alerting/v3/policies`, {});
}

async function fetchWebhooks(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<WebhookDestination[]>> {
  return ctx.provider.get<WebhookDestination[]>(`/accounts/${accountId}/alerting/v3/destinations/webhooks`, {});
}

async function fetchPagerDuty(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<PagerDutyDestination[]>> {
  return ctx.provider.get<PagerDutyDestination[]>(`/accounts/${accountId}/alerting/v3/destinations/pagerduty`, {});
}

async function fetchHistory(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  historyDays: number,
): Promise<CloudflareResponse<HistoryEvent[]>> {
  const since = new Date(Date.now() - historyDays * 86400000).toISOString();
  const before = new Date().toISOString();
  return ctx.provider.get<HistoryEvent[]>(`/accounts/${accountId}/alerting/v3/history`, {
    since,
    before,
  });
}

// ─── Webhook health derivation ────────────────────────────────────

function deriveWebhookHealth(wh: WebhookDestination): "HEALTHY" | "BROKEN" {
  if (wh.last_success === null) return "BROKEN";
  if (wh.last_failure !== null && new Date(wh.last_failure) > new Date(wh.last_success)) {
    return "BROKEN";
  }
  return "HEALTHY";
}

// ─── Per-account data fetcher ─────────────────────────────────────

async function fetchPerAccountData(
  ctx: ToolContext<CloudflareClient>,
  account: AccountResult,
  historyDays: number,
  destinationType: string,
): Promise<PerAccountData> {
  const fetchWh = destinationType === "pagerduty"
    ? Promise.resolve({ success: true, errors: [], messages: [], result: [] as WebhookDestination[] })
    : fetchWebhooks(ctx, account.id).catch(() => ({ success: false, errors: [], messages: [], result: [] as WebhookDestination[] }));

  const fetchPd = destinationType === "webhook"
    ? Promise.resolve({ success: true, errors: [], messages: [], result: [] as PagerDutyDestination[] })
    : fetchPagerDuty(ctx, account.id).catch(() => ({ success: false, errors: [], messages: [], result: [] as PagerDutyDestination[] }));

  const [policiesResult, whResult, pdResult, histResult] = await Promise.allSettled([
    fetchPolicies(ctx, account.id),
    fetchWh,
    fetchPd,
    fetchHistory(ctx, account.id, historyDays),
  ]);

  const skipped = policiesResult.status === "rejected";
  const policies = policiesResult.status === "fulfilled"
    ? (policiesResult.value.result ?? [])
    : [];
  const webhooks = whResult.status === "fulfilled" ? (whResult.value.result ?? []) : [];
  const pagerduty = pdResult.status === "fulfilled" ? (pdResult.value.result ?? []) : [];
  const history = histResult.status === "fulfilled" ? (histResult.value.result ?? []) : [];

  return {
    account_id: account.id,
    account_name: account.name,
    policies,
    webhooks,
    pagerduty,
    history,
    skipped,
  };
}

// ─── Enrichment ───────────────────────────────────────────────────

function enrichPolicies(accountData: PerAccountData): EnrichedPolicy[] {
  const webhookMap = new Map(accountData.webhooks.map((w) => [w.id, w]));
  const pdMap = new Map(accountData.pagerduty.map((p) => [p.id, p]));

  return accountData.policies.map((policy) => {
    const webhooks: EnrichedWebhookMechanism[] = (policy.mechanisms?.webhooks ?? []).map((mech) => {
      const resolved = webhookMap.get(mech.id) ?? null;
      const health = resolved ? deriveWebhookHealth(resolved) : "UNRESOLVED";
      return { ...mech, destination_health: health, resolved_webhook: resolved };
    });

    const pagerduty: EnrichedPagerDutyMechanism[] = (policy.mechanisms?.pagerduty ?? []).map((mech) => {
      const resolved = pdMap.get(mech.id) ?? null;
      const health: "HEALTHY" | "UNRESOLVED" = resolved ? "HEALTHY" : "UNRESOLVED";
      return { ...mech, destination_health: health, resolved_pagerduty: resolved };
    });

    return {
      id: policy.id,
      name: policy.name,
      enabled: policy.enabled,
      alert_type: policy.alert_type,
      mechanisms: { webhooks, pagerduty, email: policy.mechanisms?.email ?? [] },
    };
  });
}

// ─── Silent failure computation ───────────────────────────────────

function computeSilentFailures(
  accountData: PerAccountData,
  enrichedPolicies: EnrichedPolicy[],
  historyDays: number,
): SilentFailureRecord[] {
  const historyPolicyIds = new Set(accountData.history.map((h) => h.policy_id));
  const failures: SilentFailureRecord[] = [];

  for (const policy of enrichedPolicies) {
    if (!policy.enabled) continue;
    if (!historyPolicyIds.has(policy.id)) {
      failures.push({
        account_id: accountData.account_id,
        account_name: accountData.account_name,
        policy_id: policy.id,
        policy_name: policy.name,
        alert_type: policy.alert_type,
        days_without_delivery: historyDays,
      });
    }
  }

  return failures;
}

// ─── Coverage matrix computation ─────────────────────────────────

function computeCoverageMatrix(
  perAccountMap: Map<string, { data: PerAccountData; enriched: EnrichedPolicy[] }>,
  silentFailures: SilentFailureRecord[],
  alertTypeFilter: string[] | null | undefined,
): CoverageMatrixRow[] {
  const silentPolicyIds = new Set(silentFailures.map((f) => f.policy_id));
  const rows: CoverageMatrixRow[] = [];

  for (const { data, enriched } of perAccountMap.values()) {
    if (data.skipped) continue;

    const alertTypeMap = new Map<string, EnrichedPolicy[]>();
    for (const policy of enriched) {
      if (!policy.enabled) continue;
      const existing = alertTypeMap.get(policy.alert_type) ?? [];
      existing.push(policy);
      alertTypeMap.set(policy.alert_type, existing);
    }

    for (const [alertType, policies] of alertTypeMap.entries()) {
      if (alertTypeFilter && alertTypeFilter.length > 0 && !alertTypeFilter.includes(alertType)) {
        continue;
      }

      let activeDestinations = 0;
      let issues = 0;
      let hasHealthy = false;
      let hasBrokenOrUnresolved = false;
      let hasSilent = false;

      for (const policy of policies) {
        const allMechs = [
          ...policy.mechanisms.webhooks,
          ...policy.mechanisms.pagerduty,
        ];
        for (const mech of allMechs) {
          if (mech.destination_health === "HEALTHY") {
            activeDestinations++;
            hasHealthy = true;
          } else {
            issues++;
            hasBrokenOrUnresolved = true;
          }
        }
        if (silentPolicyIds.has(policy.id) && hasHealthy) {
          hasSilent = true;
        }
      }

      let coverageStatus: string;
      if (hasSilent) {
        coverageStatus = "SILENT";
      } else if (hasHealthy) {
        coverageStatus = "ACTIVE";
      } else if (hasBrokenOrUnresolved) {
        coverageStatus = "BROKEN";
      } else {
        coverageStatus = "UNCOVERED";
      }

      rows.push({
        account: data.account_name,
        alert_type: alertType,
        coverage_status: coverageStatus,
        active_destinations: String(activeDestinations),
        issues: String(issues),
      });
    }
  }

  return rows;
}

// ─── Broken destinations computation ─────────────────────────────

function computeBrokenDestinations(
  perAccountMap: Map<string, { data: PerAccountData; enriched: EnrichedPolicy[] }>,
): BrokenDestinationRow[] {
  const seen = new Set<string>();
  const rows: BrokenDestinationRow[] = [];

  for (const { data, enriched } of perAccountMap.values()) {
    for (const policy of enriched) {
      for (const mech of policy.mechanisms.webhooks) {
        if (mech.destination_health === "BROKEN" && !seen.has(mech.id)) {
          seen.add(mech.id);
          const wh = mech.resolved_webhook;
          rows.push({
            account: data.account_name,
            destination_name: mech.name,
            type: wh?.type ?? "webhook",
            url: wh?.url ?? "",
            last_success: wh?.last_success ?? "Never",
            last_failure: wh?.last_failure ?? "Never",
          });
        }
      }
    }
  }

  rows.sort((a, b) => {
    if (a.last_failure === "Never") return 1;
    if (b.last_failure === "Never") return -1;
    return new Date(b.last_failure).getTime() - new Date(a.last_failure).getTime();
  });

  return rows;
}

// ─── Remediation plan computation ────────────────────────────────

function computeRemediationPlan(
  coverageMatrix: CoverageMatrixRow[],
  brokenDestinations: BrokenDestinationRow[],
  silentFailures: SilentFailureRecord[],
): string[] {
  const plan: string[] = [];

  for (const row of coverageMatrix.filter((r) => r.coverage_status === "BROKEN")) {
    const broken = brokenDestinations.find((d) => d.account === row.account);
    const lastFailure = broken?.last_failure ?? "unknown";
    plan.push(
      `[CRITICAL] Replace or repair broken destination for alert type ${row.alert_type} in account ${row.account}: ${row.issues} broken mechanism(s), last failure at ${lastFailure}`,
    );
  }

  for (const sf of silentFailures) {
    plan.push(
      `[HIGH] Investigate silent delivery gap for policy "${sf.policy_name}" (${sf.alert_type}) in account ${sf.account_name}: no deliveries in last ${sf.days_without_delivery} days`,
    );
  }

  for (const row of coverageMatrix.filter((r) => r.coverage_status === "UNCOVERED")) {
    plan.push(
      `[MEDIUM] Create notification policy for alert type ${row.alert_type} in account ${row.account}: no active policy exists`,
    );
  }

  return plan;
}

// ─── Handler ──────────────────────────────────────────────────────

export const alertPolicyAuditHandler = async (
  rawParams: AlertPolicyAuditParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as AlertPolicyAuditParams;
  const historyDays = params.history_days ?? 30;
  const destinationType = params.destination_type ?? "all";

  // Step 1: Fetch accounts (CRITICAL)
  const accountsResponse = await fetchAccounts(ctx);
  const allAccounts = accountsResponse.result ?? [];

  if (!allAccounts.length) {
    throw noDataError("Notification", "accessible accounts");
  }

  // Step 2: Filter accounts (t2)
  const accountIds = params.account_ids;
  const filteredAccounts =
    accountIds && accountIds.length > 0
      ? allAccounts.filter((a) => accountIds.includes(a.id))
      : allAccounts;

  // Step 3: Fetch per-account data (c2–c5) in parallel per account
  const perAccountResults = await Promise.allSettled(
    filteredAccounts.map((acc) => fetchPerAccountData(ctx, acc, historyDays, destinationType)),
  );

  const perAccountMap = new Map<string, { data: PerAccountData; enriched: EnrichedPolicy[] }>();
  const accountsSkipped: string[] = [];

  for (const result of perAccountResults) {
    if (result.status === "rejected") continue;
    const data = result.value;
    if (data.skipped) {
      accountsSkipped.push(data.account_id);
    }
    const enriched = data.skipped ? [] : enrichPolicies(data);
    perAccountMap.set(data.account_id, { data, enriched });
  }

  // Step 4: Compute silent failures (t6)
  const allSilentFailures: SilentFailureRecord[] = [];
  for (const { data, enriched } of perAccountMap.values()) {
    if (!data.skipped) {
      allSilentFailures.push(...computeSilentFailures(data, enriched, historyDays));
    }
  }

  // Step 5: Compute coverage matrix (t7)
  const coverageMatrix = computeCoverageMatrix(
    perAccountMap,
    allSilentFailures,
    params.alert_type_filter,
  );

  // Step 6: Compute broken destinations (t8)
  const brokenDestinations = computeBrokenDestinations(perAccountMap);

  // Step 7: Compute remediation plan (t9)
  const remediationPlan = computeRemediationPlan(coverageMatrix, brokenDestinations, allSilentFailures);

  // Step 8: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const accountCount = filteredAccounts.length;
  const activeCount = coverageMatrix.filter((r) => r.coverage_status === "ACTIVE").length;
  const contextLine = `Audited ${accountCount} accounts: ${activeCount} alert types with active coverage, ${brokenDestinations.length} broken destinations, ${allSilentFailures.length} silent failure policies.`;

  const maxMatrixRows = getMaxResults("concise");
  const shownMatrixRows: Record<string, string>[] = coverageMatrix.slice(0, maxMatrixRows).map((r) => ({
    "Account": r.account,
    "Alert Type": r.alert_type,
    "Coverage Status": r.coverage_status,
    "Active Destinations": r.active_destinations,
    "Issues": r.issues,
  }));
  const matrixCSV = formatCSV(
    ["Account", "Alert Type", "Coverage Status", "Active Destinations", "Issues"],
    shownMatrixRows,
  );

  const maxBrokenRows = getMaxResults("concise");
  const shownBrokenRows: Record<string, string>[] = brokenDestinations.slice(0, maxBrokenRows).map((d) => ({
    "Account": d.account,
    "Destination Name": d.destination_name,
    "Type": d.type,
    "URL": d.url,
    "Last Success": d.last_success,
    "Last Failure": d.last_failure,
  }));
  const brokenCSV = formatCSV(
    ["Account", "Destination Name", "Type", "URL", "Last Success", "Last Failure"],
    shownBrokenRows,
  );

  const silentRows: Record<string, string>[] = allSilentFailures.map((sf) => ({
    "Account": sf.account_name,
    "Policy Name": sf.policy_name,
    "Alert Type": sf.alert_type,
    "Days Without Delivery": String(sf.days_without_delivery),
  }));
  const maxSilentRows = getMaxResults("concise");
  const shownSilent = silentRows.slice(0, maxSilentRows);
  const silentCSV = formatCSV(
    ["Account", "Policy Name", "Alert Type", "Days Without Delivery"],
    shownSilent,
  );

  const remediationList = remediationPlan.map((item) => `- ${item}`).join("\n");

  const sections: string[] = [
    contextLine,
    "",
    "## Alert Coverage Matrix",
    matrixCSV || "(no coverage data)",
    "",
    "## Broken Destinations",
    brokenCSV || "(no broken destinations)",
    "",
    "## Silent Failures",
    silentCSV || "(no silent failures)",
    "",
    "## Remediation Plan",
    remediationList || "(no remediation items)",
  ];

  const content = sections.join("\n");
  const totalRows = coverageMatrix.length + brokenDestinations.length + silentRows.length;
  const shownRows = shownMatrixRows.length + shownBrokenRows.length + shownSilent.length;

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, totalRows, shownRows, 0);

  // Step 9: Hints
  const hints: string[] = [
    "Coverage statuses: ACTIVE = at least one working delivery path, BROKEN = all destinations unhealthy, SILENT = no deliveries in audit window despite active policy, UNCOVERED = no policy configured for this alert type.",
    "Webhook health is determined by comparing last_success and last_failure timestamps. A webhook where last_failure > last_success is considered BROKEN.",
    "PagerDuty destinations listed in /alerting/v3/destinations/pagerduty are assumed HEALTHY — no delivery timestamps are available via the Cloudflare API for PagerDuty integrations.",
    `Alert delivery history is scoped to the audit window (default 30 days). A policy with enabled=true but zero delivery events in the window is flagged as a silent failure.`,
  ];

  if (brokenDestinations.length > 0) {
    hints.push(
      `${brokenDestinations.length} broken webhook destinations detected across accounts. Immediate remediation required to restore alert delivery paths.`,
    );
  }

  if (allSilentFailures.length > 0) {
    hints.push(
      `${allSilentFailures.length} enabled policies had no delivery events in the last ${historyDays} days. Verify whether this reflects legitimate absence of alert conditions or silent misconfiguration.`,
    );
  }

  const uncoveredCount = coverageMatrix.filter((r) => r.coverage_status === "UNCOVERED").length;
  if (uncoveredCount > 0) {
    hints.push(
      `${uncoveredCount} alert type x account combinations have no notification policy configured. Review whether these require coverage.`,
    );
  }

  if (accountsSkipped.length > 0) {
    const skippedNames = accountsSkipped
      .map((id) => filteredAccounts.find((a) => a.id === id)?.name ?? id)
      .join(", ");
    hints.push(
      `${accountsSkipped.length} accounts were skipped due to API errors (403/500): ${skippedNames}. Audit results are incomplete — rerun with elevated permissions or restrict scope via account_ids parameter.`,
    );
  }

  return { content: trimmed, hints, pagination };
};
