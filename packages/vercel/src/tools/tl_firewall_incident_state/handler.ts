import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { FirewallIncidentStateInput } from "./schema.js";
import type {
  FirewallIncidentStateParams,
  AttackModeStatus,
  FirewallConfig,
  BypassEntry,
  FirewallRule,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/vercel-output.js";
import { noDataError, validateRequiredString } from "../../adapter/vercel-errors.js";

// ─── Internal raw response types ─────────────────────────────────

interface AttackStatusRaw {
  enabled: boolean;
  enabledAt?: string | null;
  disabledAt?: string | null;
  teamId?: string;
}

interface FirewallConfigRaw {
  id: string;
  firewallEnabled?: boolean;
  enabled?: boolean;
  managedRulesetEnabled?: boolean;
  updatedAt?: string;
  teamId?: string;
}

// ─── Fetch helpers ────────────────────────────────────────────────

function firewallQuery(params: { team_id: string; project_id?: string }): Record<string, string> {
  const q: Record<string, string> = { teamId: params.team_id };
  if (params.project_id) q["projectId"] = params.project_id;
  return q;
}

async function fetchAttackStatus(
  ctx: ToolContext<VercelClient>,
  params: { team_id: string; project_id?: string },
): Promise<AttackStatusRaw> {
  return ctx.provider.get<AttackStatusRaw>("/v1/security/firewall/attack-status", firewallQuery(params));
}

async function fetchFirewallConfig(
  ctx: ToolContext<VercelClient>,
  params: { team_id: string; project_id?: string },
): Promise<FirewallConfigRaw> {
  // /v1/security/firewall/config only supports PUT/PATCH — use config/active for GET
  return ctx.provider.get<FirewallConfigRaw>("/v1/security/firewall/config/active", firewallQuery(params));
}

async function fetchFirewallBypasses(
  ctx: ToolContext<VercelClient>,
  params: { team_id: string; project_id?: string },
): Promise<BypassEntry[]> {
  const response = await ctx.provider.get<{ bypasses?: BypassEntry[] } | BypassEntry[]>(
    "/v1/security/firewall/bypass",
    firewallQuery(params),
  );
  if (Array.isArray(response)) return response;
  return response.bypasses ?? [];
}

async function fetchFirewallRules(
  ctx: ToolContext<VercelClient>,
  params: { team_id: string; project_id?: string },
): Promise<FirewallRule[]> {
  // No /v1/security/firewall/rules endpoint exists — extract rules from config/active
  try {
    const response = await ctx.provider.get<{ rules?: FirewallRule[] }>(
      "/v1/security/firewall/config/active",
      firewallQuery(params),
    );
    return response.rules ?? [];
  } catch {
    return [];
  }
}

// ─── Compute / Derive helpers ─────────────────────────────────────

function computeDetectedMode(mode: string | undefined, attackEnabled: boolean): string {
  if (mode === "incident" || mode === "normalization") return mode;
  return attackEnabled ? "incident" : "normalization";
}

function deriveRecommendedActions(detectedMode: string): string[] {
  if (detectedMode === "incident") {
    return [
      "Verify DDoS attack mode is enabled via POST /v1/security/attack-mode",
      "Document any bypass entries added during this incident",
      "Monitor active blocking rules for collateral impact on legitimate traffic",
    ];
  }
  return [
    "Disable attack mode if still enabled via the Vercel dashboard or API",
    "Review all bypass entries for stale or overly permissive entries added during the incident",
    "Verify active firewall rules match your pre-incident configuration baseline",
  ];
}

function buildContent(
  params: FirewallIncidentStateParams,
  attackMode: AttackModeStatus,
  config: FirewallConfig,
  bypassEntries: BypassEntry[],
  activeRules: FirewallRule[],
  detectedMode: string,
  maxResults: number,
): string {
  const bypassCount = bypassEntries.length;
  const activeRuleCount = activeRules.length;

  const contextLine = `Firewall incident state for team ${params.team_id} — mode: ${detectedMode} | attack mode: ${attackMode.enabled ? "enabled" : "disabled"} | ${bypassCount} bypass entries | ${activeRuleCount} active rules`;

  const kvLines = [
    `Attack Mode: ${attackMode.enabled ? "ACTIVE" : "INACTIVE"}`,
    `Enabled At: ${attackMode.enabledAt ?? "N/A"}`,
    `Disabled At: ${attackMode.disabledAt ?? "N/A"}`,
    `Firewall Enabled: ${config.firewallEnabled}`,
    `Managed Ruleset: ${config.managedRulesetEnabled}`,
    `Last Updated: ${config.updatedAt ?? "N/A"}`,
    `Mode: ${detectedMode}`,
    `Bypass Count: ${bypassCount}`,
    `Active Rule Count: ${activeRuleCount}`,
  ].join("\n");

  const rulesHeaders = ["Name", "Action", "Condition", "Status"];
  const rulesRows: Record<string, string>[] = activeRules.slice(0, maxResults).map((r) => ({
    "Name": r.name,
    "Action": r.action,
    "Condition": r.condition,
    "Status": r.active ? "active" : "inactive",
  }));
  const rulesSection = activeRules.length > 0 ? formatCSV(rulesHeaders, rulesRows) : "No active rules.";

  const bypassHeaders = ["IP/CIDR", "Action", "Note", "Created At"];
  const bypassRows: Record<string, string>[] = bypassEntries.slice(0, maxResults).map((b) => ({
    "IP/CIDR": b.ip,
    "Action": b.action,
    "Note": b.note ?? "",
    "Created At": b.createdAt,
  }));
  const bypassSection = bypassEntries.length > 0 ? formatCSV(bypassHeaders, bypassRows) : "No bypass entries.";

  const actionsSection = deriveRecommendedActions(detectedMode).map((a) => `- ${a}`).join("\n");

  return [
    contextLine,
    "",
    "## Firewall Incident State",
    kvLines,
    "",
    "## Active Firewall Rules",
    rulesSection,
    "",
    "## Bypass Entries",
    bypassSection,
    "",
    "## Recommended Actions",
    actionsSection,
  ].join("\n");
}

// ─── Handler ──────────────────────────────────────────────────────

export const firewallIncidentStateHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<VercelClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as FirewallIncidentStateParams;
  validateRequiredString(params.team_id, "team_id");

  // Step 1: Fetch all 4 APIs in parallel
  const [r1, r2, r3, r4] = await Promise.allSettled([
    fetchAttackStatus(ctx, params),
    fetchFirewallConfig(ctx, params),
    fetchFirewallBypasses(ctx, params),
    fetchFirewallRules(ctx, params),
  ]);

  if (r1.status === "rejected") throw r1.reason;

  const attackStatusRaw = r1.value;

  const degraded: string[] = [];
  const firewallConfigRaw: FirewallConfigRaw = r2.status === "fulfilled"
    ? r2.value
    : { id: "none", firewallEnabled: false, managedRulesetEnabled: false, updatedAt: undefined };
  if (r2.status === "rejected") degraded.push("FirewallConfig");
  const bypasses = r3.status === "fulfilled" ? r3.value : [];
  const allRules = r4.status === "fulfilled" ? r4.value : [];
  if (r3.status === "rejected") degraded.push("FirewallBypasses");
  if (r4.status === "rejected") degraded.push("FirewallRules");

  // Step 2: Transform
  // t1: Extract attack mode status
  const attackMode: AttackModeStatus = {
    enabled: attackStatusRaw.enabled,
    enabledAt: attackStatusRaw.enabledAt ?? null,
    disabledAt: attackStatusRaw.disabledAt ?? null,
  };

  // t2: Extract firewall config (handle firewallEnabled ?? enabled fallback)
  const firewallConfig: FirewallConfig = {
    id: firewallConfigRaw.id,
    firewallEnabled: firewallConfigRaw.firewallEnabled ?? firewallConfigRaw.enabled ?? false,
    managedRulesetEnabled: firewallConfigRaw.managedRulesetEnabled ?? false,
    updatedAt: firewallConfigRaw.updatedAt ?? "",
  };

  // t3: Sort bypass entries by createdAt DESC
  const bypassEntries = [...bypasses].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  // t4: Filter active rules only
  const activeRules = allRules.filter((r) => r.active === true);

  // t5: Compute detected mode
  const detectedMode = computeDetectedMode(params.mode, attackMode.enabled);

  const bypassCount = bypassEntries.length;
  const activeRuleCount = activeRules.length;

  if (!attackStatusRaw && !firewallConfigRaw) {
    throw noDataError("SecurityFirewall", `team ${params.team_id}`);
  }

  // Step 3: Format output
  const budget = getTokenBudget("detailed", ctx.env);
  const maxResults = getMaxResults("detailed");

  const content = buildContent(params, attackMode, firewallConfig, bypassEntries, activeRules, detectedMode, maxResults);

  const total = bypassCount + activeRuleCount;
  const shown = Math.min(bypassCount, maxResults) + Math.min(activeRuleCount, maxResults);
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shown, 0);

  // Step 4: Hints
  const hints: string[] = [
    "Attack mode (DDoS protection) is enabled via POST /v1/security/attack-mode — this tool reads current state only and does not modify firewall settings.",
    "Bypass entries persist after attack mode is disabled and must be reviewed for cleanup during post-incident normalization.",
    "Firewall rules with action 'block' or 'challenge' are active blocking rules — verify these match your pre-incident baseline during normalization.",
  ];

  if (attackMode.enabled) {
    hints.push("DDoS attack mode is currently ACTIVE — document all bypass entries being added and monitor active blocking rules for collateral impact on legitimate traffic.");
  }
  if (bypassCount > 10) {
    hints.push(`${bypassCount} bypass entries present — high count may indicate entries accumulated during incident; review each for stale or overly permissive entries before normalization is complete.`);
  }
  if (!attackMode.enabled && detectedMode === "normalization") {
    hints.push("Attack mode is disabled — verify active firewall rule configuration matches your pre-incident baseline before closing the incident.");
  }
  if (!attackMode.enabled && detectedMode === "incident") {
    hints.push("Attack mode is not currently active but 'incident' mode was explicitly requested — confirm whether activation is still required or if the attack has already subsided.");
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};

void FirewallIncidentStateInput;
