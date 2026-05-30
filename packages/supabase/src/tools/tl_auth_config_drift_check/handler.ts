import type { ToolContext } from "@hugr/kernel/tool";
import type { ToolResult } from "../../types/index.js";
import type { SupabaseProvider } from "../../adapter/client.js";
import { AuthConfigDriftCheckInput } from "./schema.js";
import type {
  AuthConfigDriftCheckParams,
  HealthResponse,
  AuthConfigResponse,
  AuditLogEntry,
  AuditLogResponse,
  HealthStatus,
  ConfigSnapshot,
  DriftSummary,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/supabase-output.js";
import { noDataError } from "../../adapter/supabase-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchAuthHealth(ctx: ToolContext<SupabaseProvider>): Promise<HealthResponse> {
  try {
    return await ctx.provider.supabase.get<HealthResponse>("/auth/health", {});
  } catch {
    return { version: null, name: null, description: null };
  }
}

async function fetchAuthConfig(
  ctx: ToolContext<SupabaseProvider>,
  projectRef: string,
): Promise<AuthConfigResponse> {
  return ctx.provider.supabase.get<AuthConfigResponse>(
    `/v1/projects/${projectRef}/config/auth`,
    {},
  );
}

async function fetchAuditLogs(
  ctx: ToolContext<SupabaseProvider>,
  perPage: number,
): Promise<AuditLogResponse> {
  const queryParams: Record<string, string> = {
    page: "1",
    per_page: String(perPage),
  };
  return ctx.provider.supabase.get<AuditLogResponse>("/auth/admin/audit", queryParams);
}

// ─── Derive helpers ──────────────────────────────────────────────

function deriveHealthStatus(health: HealthResponse): HealthStatus {
  const is_healthy =
    health !== null &&
    health.version !== undefined &&
    health.version !== null;
  return {
    is_healthy,
    version: health.version ?? "unknown",
    service_name: health.name ?? "GoTrue",
    description: health.description ?? null,
  };
}

function deriveConfigSnapshot(config: AuthConfigResponse): ConfigSnapshot {
  const enabled_providers = Object.entries(config)
    .filter(([k, v]) => k.startsWith("external_") && k.endsWith("_enabled") && v === true)
    .map(([k]) => k.replace("external_", "").replace("_enabled", ""))
    .sort();
  return {
    site_url: config.site_url ?? null,
    jwt_expiry: config.jwt_expiry ?? null,
    enable_email_signup: config.enable_email_signup ?? null,
    enable_phone_signup: config.enable_phone_signup ?? null,
    mfa_totp_enabled: config.mfa_totp_enabled ?? null,
    password_min_length: config.password_min_length ?? null,
    security_captcha_enabled: config.security_captcha_enabled ?? null,
    require_reauthentication_for_password_update:
      config.security_update_password_require_reauthentication ?? null,
    enabled_providers,
  };
}

const CONFIG_CHANGE_KEYWORDS = [
  "config_update", "auth_config_update", "admin_update", "system_update", "settings_update",
];
const AUTH_FAILURE_KEYWORDS = [
  "login_failure", "sign_in_failure", "token_revoked", "rate_limit",
  "user_banned", "user_locked", "mfa_failure", "auth_error",
];

function categorizeEvent(action: string): string {
  const lower = action.toLowerCase();
  if (CONFIG_CHANGE_KEYWORDS.some(kw => lower.includes(kw))) return "CONFIG_CHANGE";
  if (AUTH_FAILURE_KEYWORDS.some(kw => lower.includes(kw))) return "AUTH_FAILURE";
  return "OTHER";
}

function filterDeployWindowEvents(
  auditResponse: AuditLogResponse,
  deployStart: string,
  deployEnd: string | null | undefined,
): AuditLogEntry[] {
  const startTs = new Date(deployStart);
  const endTs = deployEnd ? new Date(deployEnd) : new Date();
  const raw = auditResponse?.audit_log ?? [];
  return raw
    .filter(e => {
      const t = new Date(e.timestamp);
      return t >= startTs && t <= endTs;
    })
    .map(e => ({ ...e, category: categorizeEvent(e.action ?? "") }))
    .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
}

function computeDriftSummary(
  healthStatus: HealthStatus,
  deployWindowEvents: AuditLogEntry[],
): DriftSummary {
  const config_change_count = deployWindowEvents.filter(e => e.category === "CONFIG_CHANGE").length;
  const auth_failure_count = deployWindowEvents.filter(e => e.category === "AUTH_FAILURE").length;
  const total_events_in_window = deployWindowEvents.length;
  const event_anomaly_detected = config_change_count > 0 || auth_failure_count > 0;
  const health_verdict = healthStatus.is_healthy ? "HEALTHY" : "DEGRADED";
  let overall_verdict: string;
  if (health_verdict === "DEGRADED") {
    overall_verdict = "FAIL";
  } else if (event_anomaly_detected) {
    overall_verdict = "INVESTIGATE";
  } else {
    overall_verdict = "PASS";
  }
  return {
    health_verdict,
    overall_verdict,
    event_anomaly_detected,
    config_change_count,
    auth_failure_count,
    total_events_in_window,
    service_version: healthStatus.version,
  };
}

// ─── Handler ─────────────────────────────────────────────────────

export const authConfigDriftCheckHandler= async (rawParams: Record<string, unknown>, ctx: ToolContext<SupabaseProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as AuthConfigDriftCheckParams;
  const perPage = params.per_page ?? 50;

  // ── Step 1: Fetch data (Tier B — parallel, Promise.allSettled) ──
  const [r1, r2, r3] = await Promise.allSettled([
    fetchAuthHealth(ctx),
    fetchAuthConfig(ctx, params.project_ref),
    fetchAuditLogs(ctx, perPage),
  ]);

  // c1: CRITICAL with FALLBACK on 500/503 — fetchAuthHealth never throws (returns fallback)
  const rawHealth = r1.status === "fulfilled" ? r1.value : { version: null, name: null, description: null };

  // c2: CRITICAL — raise if failed
  if (r2.status === "rejected") {
    throw noDataError("AuthConfig", `project ${params.project_ref}`);
  }
  const authConfig = r2.value;

  // c3: ENRICHMENT — RETURN_EMPTY on failure
  const degraded: string[] = [];
  const auditResponse: AuditLogResponse =
    r3.status === "fulfilled" ? r3.value : { audit_log: [] };
  if (r3.status === "rejected") degraded.push("AuditLog");

  // ── Step 2: Transform ───────────────────────────────────────────

  // t1: extract health status
  const healthStatus = deriveHealthStatus(rawHealth as HealthResponse);

  // t2: extract config snapshot
  const configSnapshot = deriveConfigSnapshot(authConfig);

  // t3: filter and categorize deploy window events
  const deployWindowEvents = filterDeployWindowEvents(
    auditResponse,
    params.deploy_start,
    params.deploy_end,
  );

  // t4: compute drift summary
  const driftSummary = computeDriftSummary(healthStatus, deployWindowEvents);

  // ── Step 3: Format output ───────────────────────────────────────

  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const deployEndLabel = params.deploy_end ?? "now";

  const contextLine =
    `Project: ${params.project_ref} | Deploy window: ${params.deploy_start} → ${deployEndLabel}` +
    ` | Health: ${driftSummary.health_verdict} | Verdict: ${driftSummary.overall_verdict}`;

  const parts: string[] = [contextLine];

  // Section 1: Auth Service Health (KV_PAIRS)
  parts.push("\n## Auth Service Health");
  parts.push(`is_healthy: ${healthStatus.is_healthy}`);
  parts.push(`version: ${healthStatus.version}`);
  parts.push(`service_name: ${healthStatus.service_name}`);
  if (healthStatus.description !== null) {
    parts.push(`description: ${healthStatus.description}`);
  }

  // Section 2: Current AuthConfig Snapshot (KV_PAIRS)
  parts.push("\n## Current AuthConfig Snapshot");
  parts.push(`site_url: ${configSnapshot.site_url ?? "null"}`);
  parts.push(`jwt_expiry: ${configSnapshot.jwt_expiry ?? "null"}`);
  parts.push(`enable_email_signup: ${configSnapshot.enable_email_signup ?? "null"}`);
  parts.push(`enable_phone_signup: ${configSnapshot.enable_phone_signup ?? "null"}`);
  parts.push(`mfa_totp_enabled: ${configSnapshot.mfa_totp_enabled ?? "null"}`);
  parts.push(`password_min_length: ${configSnapshot.password_min_length ?? "null"}`);
  parts.push(`security_captcha_enabled: ${configSnapshot.security_captcha_enabled ?? "null"}`);
  parts.push(
    `require_reauthentication_for_password_update: ${configSnapshot.require_reauthentication_for_password_update ?? "null"}`,
  );
  parts.push(`enabled_providers: ${configSnapshot.enabled_providers.join(", ") || "(none)"}`);

  // Section 3: Deploy Window Audit Events (TABLE)
  const shownEvents = deployWindowEvents.slice(0, maxResults);
  parts.push(
    `\n## Deploy Window Audit Events (${shownEvents.length} of ${deployWindowEvents.length}` +
    (degraded.length > 0 ? " — audit log unavailable)" : ")"),
  );
  if (shownEvents.length === 0) {
    parts.push("No events in deploy window.");
  } else {
    const headers = ["Timestamp", "Action", "Category", "Actor ID", "Actor Username", "Log Type"];
    const rows: Record<string, string>[] = shownEvents.map(e => ({
      "Timestamp": e.timestamp,
      "Action": e.action,
      "Category": e.category ?? "OTHER",
      "Actor ID": e.actor_id,
      "Actor Username": e.actor_username,
      "Log Type": e.log_type,
    }));
    parts.push(formatCSV(headers, rows));
  }

  // Section 4: Drift Assessment Summary (KV_PAIRS)
  parts.push("\n## Drift Assessment Summary");
  parts.push(`health_verdict: ${driftSummary.health_verdict}`);
  parts.push(`overall_verdict: ${driftSummary.overall_verdict}`);
  parts.push(`event_anomaly_detected: ${driftSummary.event_anomaly_detected}`);
  parts.push(`config_change_count: ${driftSummary.config_change_count}`);
  parts.push(`auth_failure_count: ${driftSummary.auth_failure_count}`);
  parts.push(`total_events_in_window: ${driftSummary.total_events_in_window}`);
  parts.push(`service_version: ${driftSummary.service_version}`);

  const content = parts.join("\n");
  const total = deployWindowEvents.length;
  const shown = shownEvents.length;

  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shown, 0);

  // ── Step 4: Hints ───────────────────────────────────────────────

  const hints: string[] = [
    "Auth config fields prefixed with 'external_*_enabled: true' correspond to active OAuth providers. For example, 'external_google_enabled: true' means Google OAuth is currently enabled. Compare the enabled_providers list against the pre-deploy snapshot to detect unintended provider state changes.",
    "The /auth/health endpoint confirms GoTrue is responding. A successful HTTP 200 response with a version field indicates the auth service is operational. An HTTP 5xx response or a null version in the fallback response means the service is degraded or unreachable.",
    "Audit log entries from /auth/admin/audit do not support server-side date-range filtering. All deploy-window scoping in this tool is performed client-side by comparing each entry's timestamp against params.deploy_start and params.deploy_end. Increase per_page if the deploy window is long or the project has high auth traffic volume.",
  ];

  if (driftSummary.overall_verdict === "PASS") {
    hints.push(
      `Auth service is healthy (v${driftSummary.service_version}) and no anomalous events were detected in the deploy window. Post-deploy auth state looks clean.`,
    );
  }
  if (driftSummary.overall_verdict === "FAIL") {
    hints.push(
      "Auth service health check returned a DEGRADED status — the service may be unavailable or still restarting after the deploy. Do not close the deploy window until the health endpoint returns a valid version response.",
    );
  }
  if (driftSummary.overall_verdict === "INVESTIGATE") {
    hints.push(
      `${driftSummary.config_change_count} configuration-change event(s) and ${driftSummary.auth_failure_count} authentication failure event(s) detected in the deploy window. Review the Deploy Window Audit Events section to determine whether these are expected or represent unintended drift.`,
    );
  }
  if (driftSummary.config_change_count > 0) {
    hints.push(
      `${driftSummary.config_change_count} config-change event(s) detected during the deploy window. Diff the Current AuthConfig Snapshot against the pre-deploy snapshot to verify no provider enablement state, JWT settings, or security policy was unintentionally modified.`,
    );
  }
  if (driftSummary.auth_failure_count > 0) {
    hints.push(
      `${driftSummary.auth_failure_count} authentication failure event(s) logged during the deploy window. Check whether these represent a spike above baseline — a sudden increase in failures may indicate auth service misconfiguration introduced by the deploy.`,
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};

void AuthConfigDriftCheckInput;
