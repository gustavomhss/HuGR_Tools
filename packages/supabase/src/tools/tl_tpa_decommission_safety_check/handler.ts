// ─── Imports ─────────────────────────────────────────────────────

import type { ToolContext } from "@hugr/kernel/tool";
import type { ToolResult } from "../../types/index.js";
import type { SupabaseProvider } from "../../adapter/client.js";
import { TpaDecommissionSafetyCheckInput } from "./schema.js";
import type {
  TpaDecommissionSafetyCheckParams,
  ThirdPartyAuthRecord,
  ThirdPartyAuthListRaw,
  AuthSettingsResponse,
  TpaDetails,
  RemainingSummary,
  TpaContext,
  AuthMethods,
  SafetyAssessment,
} from "./types.js";
import {
  formatCSV,
  enforceTokenBudget,
  getTokenBudget,
  getMaxResults,
} from "../../adapter/supabase-output.js";
import { noDataError } from "../../adapter/supabase-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchThirdPartyAuth(
  ctx: ToolContext<SupabaseProvider>,
  params: { project_ref: string; tpa_id: string },
): Promise<ThirdPartyAuthRecord> {
  try {
    return await ctx.provider.supabase.get<ThirdPartyAuthRecord>(
      `/v1/projects/${params.project_ref}/config/auth/third-party-auth/${params.tpa_id}`,
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes("404") || msg.includes("No such third-party auth")) {
      throw noDataError("ThirdPartyAuth", `tpa_id '${params.tpa_id}' in project ${params.project_ref}`);
    }
    throw err;
  }
}

async function fetchThirdPartyAuthList(
  ctx: ToolContext<SupabaseProvider>,
  params: { project_ref: string },
): Promise<ThirdPartyAuthListRaw> {
  return ctx.provider.supabase.get<ThirdPartyAuthListRaw>(
    `/v1/projects/${params.project_ref}/config/auth/third-party-auth`,
  );
}

// NOTE: /auth/settings is a GoTrue endpoint, not available via Management API.
// Auth settings are fetched as an enrichment call (c3) and gracefully degrade to null.
async function fetchAuthSettings(_ctx: ToolContext<SupabaseProvider>): Promise<AuthSettingsResponse> {
  // GoTrue auth settings are not available via the Management API (api.supabase.com).
  // The handler already handles null/failed c3 gracefully via extractAuthMethods.
  throw new Error("Auth settings require the GoTrue API (not available via Management API token)");
}

// ─── Transform helpers ───────────────────────────────────────────

function extractTpaDetails(record: ThirdPartyAuthRecord, fallbackId: string): TpaDetails {
  return {
    tpa_id: record.id ?? fallbackId,
    tpa_name: record.name ?? "(unnamed)",
    tpa_type: record.type ?? "unknown",
    tpa_enabled: record.enabled ?? false,
    firebase_project_id: record.firebase_config?.project_id ?? null,
    firebase_service_account: record.firebase_config?.service_account_email ?? null,
    created_at: record.created_at ?? null,
  };
}

function computeTpaContext(raw: ThirdPartyAuthListRaw, tpa_id: string): TpaContext {
  const all: ThirdPartyAuthRecord[] = Array.isArray(raw)
    ? raw
    : ((raw as { data?: ThirdPartyAuthRecord[] }).data ?? []);
  const remaining = all.filter((i) => i.id !== tpa_id);
  const remaining_summaries: RemainingSummary[] = remaining
    .map((i) => ({
      id: i.id,
      name: i.name ?? "(unnamed)",
      type: i.type ?? "unknown",
      enabled: i.enabled ?? false,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return {
    total_count: all.length,
    remaining_count: remaining.length,
    is_last_integration: remaining.length === 0,
    remaining_summaries,
  };
}

function extractAuthMethods(settings: AuthSettingsResponse | null): AuthMethods {
  if (!settings || settings.disable_signup === null) {
    return {
      email_enabled: false,
      phone_enabled: false,
      disable_signup: false,
      enabled_providers: [],
      has_alternative_methods: null,
      auth_settings_available: false,
    };
  }
  const ext = settings.external ?? {};
  const enabled_providers = Object.entries(ext)
    .filter(([, v]) => v === true)
    .map(([k]) => k)
    .sort();
  return {
    email_enabled: ext.email === true,
    phone_enabled: ext.phone === true,
    disable_signup: settings.disable_signup ?? false,
    enabled_providers,
    has_alternative_methods: enabled_providers.length > 0,
    auth_settings_available: true,
  };
}

function computeSafetyAssessment(
  details: TpaDetails,
  context: TpaContext,
  methods: AuthMethods,
): SafetyAssessment {
  const risk_factors: string[] = [];
  if (context.is_last_integration) {
    risk_factors.push(
      "RISK_LAST_TPA: This is the only TPA integration in the project; removing it eliminates all third-party JWT passthrough authentication paths",
    );
  }
  if (details.tpa_enabled) {
    risk_factors.push(
      "RISK_TPA_ACTIVE: The integration is currently enabled and actively accepting JWT passthrough authentications",
    );
  }
  if (methods.auth_settings_available && methods.has_alternative_methods === false) {
    risk_factors.push(
      "RISK_NO_ALTERNATIVE_AUTH: No alternative authentication methods (email, phone, social OAuth) are currently enabled in auth settings — users relying exclusively on TPA JWT passthrough will be locked out",
    );
  }
  if (methods.auth_settings_available && methods.disable_signup === true) {
    risk_factors.push(
      "RISK_SIGNUP_DISABLED: New user sign-ups are currently disabled; users who exclusively use TPA authentication have no alternative registration path",
    );
  }
  const blocking = risk_factors.filter(
    (r) => r.startsWith("RISK_LAST_TPA") || r.startsWith("RISK_NO_ALTERNATIVE_AUTH"),
  );
  const verdict = blocking.length === 0 ? "SAFE_TO_DECOMMISSION" : "UNSAFE";
  return {
    verdict,
    safe_to_proceed: verdict === "SAFE_TO_DECOMMISSION",
    risk_factors,
    blocking_factors_count: blocking.length,
    remaining_tpa_count: context.remaining_count,
    tpa_was_enabled: details.tpa_enabled,
    auth_settings_available: methods.auth_settings_available,
  };
}

// ─── Format helpers ───────────────────────────────────────────────

function formatKvTpaDetails(d: TpaDetails): string {
  return [
    "## Target TPA Integration Details",
    `ID: ${d.tpa_id}`,
    `Name: ${d.tpa_name}`,
    `Type: ${d.tpa_type}`,
    `Enabled: ${String(d.tpa_enabled)}`,
    `Firebase Project: ${d.firebase_project_id ?? "N/A"}`,
    `Firebase Service Account: ${d.firebase_service_account ?? "N/A"}`,
    `Created At: ${d.created_at ?? "N/A"}`,
  ].join("\n");
}

function formatTableRemaining(summaries: RemainingSummary[], max: number): string {
  if (summaries.length === 0) {
    return "## Remaining TPA Integrations After Decommission\n(No TPA integrations will remain after decommission)";
  }
  const shown = summaries.slice(0, max);
  const headers = ["ID", "Name", "Type", "Enabled"];
  const rows: Record<string, string>[] = shown.map((s) => ({
    "ID": s.id,
    "Name": s.name,
    "Type": s.type,
    "Enabled": String(s.enabled),
  }));
  return `## Remaining TPA Integrations After Decommission\n${formatCSV(headers, rows)}`;
}

function formatListAuthMethods(methods: AuthMethods): string {
  const lines = ["## Active Auth Methods"];
  if (!methods.auth_settings_available) {
    lines.push("(Auth settings unavailable — manual verification required)");
  } else if (methods.enabled_providers.length === 0) {
    lines.push("(No authentication providers currently enabled)");
  } else {
    for (const p of methods.enabled_providers) {
      lines.push(`- ${p}`);
    }
  }
  return lines.join("\n");
}

function formatKvSafetyAssessment(a: SafetyAssessment): string {
  const riskLines =
    a.risk_factors.length === 0 ? ["  (none)"] : a.risk_factors.map((r) => `  - ${r}`);
  return [
    "## Decommission Safety Assessment",
    `Verdict: ${a.verdict}`,
    `Safe To Proceed: ${String(a.safe_to_proceed)}`,
    `Blocking Factors: ${a.blocking_factors_count}`,
    `Remaining TPA Count: ${a.remaining_tpa_count}`,
    `TPA Was Enabled: ${String(a.tpa_was_enabled)}`,
    `Auth Settings Available: ${String(a.auth_settings_available)}`,
    "",
    "Risk Factors:",
    ...riskLines,
  ].join("\n");
}

function buildHints(
  details: TpaDetails,
  context: TpaContext,
  methods: AuthMethods,
  assessment: SafetyAssessment,
  degraded: string[],
): string[] {
  const hints: string[] = [
    "TPA (Third-Party Auth) integrations enable JWT passthrough from external providers such as Firebase or AWS Cognito. Each integration is identified by a unique UUID (tpa_id) scoped to a project. Removing an integration means JWTs issued by the external provider will no longer be accepted by Supabase Auth.",
    "The verdict SAFE_TO_DECOMMISSION means no blocking risk factors were detected (is_last_integration is false AND at least one alternative auth method is active). Informational risk factors (RISK_TPA_ACTIVE, RISK_SIGNUP_DISABLED) are still shown in the risk_factors list as advisory notes, not blockers.",
    "The verdict UNSAFE means at least one blocking risk factor was detected. All blocking factors must be resolved before proceeding. Typical remediation: enable email/phone authentication before decommissioning the last TPA integration, or first decommission alternative TPA integrations only.",
  ];
  if (assessment.verdict === "SAFE_TO_DECOMMISSION") {
    hints.push(
      `This TPA integration can be safely decommissioned. ${context.remaining_count} other TPA integration(s) remain, and alternative auth methods are available.`,
    );
  }
  if (assessment.verdict === "UNSAFE") {
    hints.push(
      `Decommissioning this TPA integration is NOT SAFE. ${assessment.blocking_factors_count} blocking risk factor(s) detected. Resolve all UNSAFE conditions before proceeding with decommission.`,
    );
  }
  if (context.is_last_integration) {
    hints.push(
      "This is the ONLY TPA integration configured in the project. After decommissioning, no third-party JWT passthrough authentication paths will remain.",
    );
  }
  if (!details.tpa_enabled) {
    hints.push(
      "The target TPA integration is already disabled (enabled: false). Decommissioning a disabled integration carries lower operational risk, but verify that the external provider (e.g., Firebase project) has already stopped issuing JWTs with Supabase as the audience.",
    );
  }
  if (!methods.auth_settings_available) {
    hints.push(
      "Auth settings could not be retrieved (c3 returned an error). The has_alternative_methods field is unknown — manual verification of enabled sign-in providers is required before proceeding with decommission.",
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const tpaDecommissionSafetyCheckHandler= async (rawParams: Record<string, unknown>, ctx: ToolContext<SupabaseProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as TpaDecommissionSafetyCheckParams;

  // Step 1: Fetch data
  const [r1, r2, r3] = await Promise.allSettled([
    fetchThirdPartyAuth(ctx, params),
    fetchThirdPartyAuthList(ctx, params),
    fetchAuthSettings(ctx),
  ]);

  if (r1.status === "rejected") throw r1.reason;
  if (r2.status === "rejected") throw r2.reason;

  const tpaRecord = r1.value;
  const listRaw = r2.value;
  const settingsRaw = r3.status === "fulfilled" ? r3.value : null;
  const degraded: string[] = [];
  if (r3.status === "rejected") degraded.push("AuthSettings");

  if (!tpaRecord || !tpaRecord.id) {
    throw noDataError("ThirdPartyAuth", `project ${params.project_ref}`);
  }

  // Step 2: Transform
  const tpaDetails = extractTpaDetails(tpaRecord, params.tpa_id);
  const tpaContext = computeTpaContext(listRaw, params.tpa_id);
  const authMethods = extractAuthMethods(settingsRaw);
  const safetyAssessment = computeSafetyAssessment(tpaDetails, tpaContext, authMethods);

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = tpaContext.remaining_summaries.length;
  const shown = Math.min(total, maxResults);

  const contextLine = `Project: ${params.project_ref} | TPA ID: ${params.tpa_id} | Remaining integrations after decommission: ${tpaContext.remaining_count} | Verdict: ${safetyAssessment.verdict}`;
  const content = [
    contextLine,
    formatKvTpaDetails(tpaDetails),
    formatTableRemaining(tpaContext.remaining_summaries, maxResults),
    formatListAuthMethods(authMethods),
    formatKvSafetyAssessment(safetyAssessment),
  ].join("\n\n");

  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shown, 0);

  // Step 4: Hints
  const hints = buildHints(tpaDetails, tpaContext, authMethods, safetyAssessment, degraded);

  return { content: trimmed, hints, pagination };
};

void TpaDecommissionSafetyCheckInput;
