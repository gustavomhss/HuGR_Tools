import type { ToolContext } from "@hugr/kernel/tool";
import type { ToolResult } from "../../types/index.js";
import type { SupabaseProvider } from "../../adapter/client.js";
import { JwtSigningKeyAuditInput } from "./schema.js";
import type {
  JwtSigningKeyAuditParams,
  SigningKeyItem,
  AgedKey,
  PolicyViolation,
  HealthStatus,
  ComplianceSummary,
  AuditEvent,
  ForensicSummary,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/supabase-output.js";
import { noDataError } from "../../adapter/supabase-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchSigningKeys(ctx: ToolContext<SupabaseProvider>, ref: string): Promise<SigningKeyItem[]> {
  const response = await ctx.provider.supabase.get<{ keys: SigningKeyItem[] }>(`/v1/projects/${ref}/config/auth/signing-keys`);
  return response.keys ?? [];
}

async function fetchSigningKey(ctx: ToolContext<SupabaseProvider>, ref: string, id: string): Promise<SigningKeyItem | null> {
  try {
    return await ctx.provider.supabase.get<SigningKeyItem>(`/v1/projects/${ref}/config/auth/signing-keys/${id}`);
  } catch {
    return null;
  }
}

async function fetchLegacyKey(ctx: ToolContext<SupabaseProvider>, ref: string): Promise<SigningKeyItem | null> {
  try {
    return await ctx.provider.supabase.get<SigningKeyItem>(`/v1/projects/${ref}/config/auth/signing-keys/legacy`);
  } catch {
    return null;
  }
}

async function fetchAuthHealth(ref: string): Promise<HealthStatus> {
  try {
    const res = await fetch(`https://${ref}.supabase.co/auth/v1/health`);
    if (!res.ok) return { healthy: null, version: null };
    const data = await res.json() as { healthy?: boolean; version?: string };
    return { healthy: data.healthy ?? null, version: data.version ?? null };
  } catch {
    return { healthy: null, version: null };
  }
}

async function fetchAuditLog(ref: string, from?: string, to?: string): Promise<AuditEvent[]> {
  try {
    const url = new URL(`https://${ref}.supabase.co/auth/v1/admin/audit`);
    if (from) url.searchParams.set("query_from", from);
    url.searchParams.set("query_to", to ?? new Date().toISOString());
    url.searchParams.set("page", "1");
    url.searchParams.set("per_page", "100");
    const res = await fetch(url.toString());
    if (!res.ok) return [];
    const data = await res.json() as { data?: AuditEvent[] };
    return data.data ?? [];
  } catch {
    return [];
  }
}

// ─── Compute / Derive helpers ─────────────────────────────────────

function computeAgedKeys(keys: SigningKeyItem[]): AgedKey[] {
  const now = Date.now();
  return keys.map(k => ({
    ...k,
    age_days: Math.floor((now - new Date(k.created_at).getTime()) / (1000 * 60 * 60 * 24)),
  }));
}

function filterViolations(keysWithAge: AgedKey[], maxAge: number): PolicyViolation[] {
  return keysWithAge
    .filter(k => k.age_days > maxAge)
    .map(k => ({ ...k, days_over_limit: k.age_days - maxAge }));
}

function enrichWithDetail(keysWithAge: AgedKey[], detail: SigningKeyItem | null): AgedKey[] {
  if (!detail) return keysWithAge;
  return keysWithAge.map(k =>
    k.id === detail.id ? { ...k, ...detail, age_days: k.age_days } : k,
  );
}

function enrichWithLegacy(
  enriched: AgedKey[],
  legacy: SigningKeyItem | null,
): { fullInventory: AgedKey[]; legacyAgeDays: number | null } {
  if (!legacy) {
    return { fullInventory: enriched.map(k => ({ ...k, is_legacy: false })), legacyAgeDays: null };
  }
  const legacyAgeDays = Math.floor((Date.now() - new Date(legacy.created_at).getTime()) / (1000 * 60 * 60 * 24));
  const found = enriched.find(k => k.id === legacy.id);
  if (found) {
    return {
      fullInventory: enriched.map(k =>
        k.id === legacy.id ? { ...k, is_legacy: true, legacy_age_days: legacyAgeDays } : k,
      ),
      legacyAgeDays,
    };
  }
  const synthetic: AgedKey = { ...legacy, age_days: legacyAgeDays, is_legacy: true, legacy_age_days: legacyAgeDays };
  return { fullInventory: [...enriched, synthetic], legacyAgeDays };
}

function computeCompliance(
  fullInventory: AgedKey[],
  violations: PolicyViolation[],
  health: HealthStatus,
): ComplianceSummary {
  const total = fullInventory.length;
  const violationCount = violations.length;
  const riskLevel: "HIGH" | "MEDIUM" | "LOW" =
    violationCount > 0 && health.healthy === false ? "HIGH"
    : violationCount > 0 ? "MEDIUM"
    : "LOW";
  return {
    total_keys: total,
    active_keys: fullInventory.filter(k => k.status === "active").length,
    legacy_keys: fullInventory.filter(k => k.is_legacy === true).length,
    policy_violation_count: violationCount,
    oldest_key_age_days: total > 0 ? Math.max(...fullInventory.map(k => k.age_days)) : 0,
    auth_healthy: health.healthy,
    risk_level: riskLevel,
  };
}

function processForensicEvents(events: AuditEvent[], from?: string, to?: string): AuditEvent[] {
  const windowStart = from ? new Date(from) : new Date(0);
  const windowEnd = to ? new Date(to) : new Date();
  return events
    .filter(e => { const t = new Date(e.created_at); return t >= windowStart && t <= windowEnd; })
    .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
}

function computeForensicSummary(events: AuditEvent[], from: string | undefined, to: string): ForensicSummary {
  return {
    total_audit_events: events.length,
    unique_actors: new Set(events.map(e => e.actor_id)).size,
    unique_ips: new Set(events.map(e => e.ip_address)).size,
    suspicious_pattern_detected: events.some(e =>
      typeof e.action === "string" &&
      (e.action.toLowerCase().includes("token") || e.action.toLowerCase().includes("sign")),
    ),
    window_start: from ?? "",
    window_end: to,
  };
}

// ─── Format helpers ───────────────────────────────────────────────

function buildComplianceKV(c: ComplianceSummary): string {
  return [
    `Total Keys: ${c.total_keys}`,
    `Active Keys: ${c.active_keys}`,
    `Legacy Keys: ${c.legacy_keys}`,
    `Policy Violations: ${c.policy_violation_count}`,
    `Oldest Key Age (days): ${c.oldest_key_age_days}`,
    `Auth Healthy: ${c.auth_healthy ?? "unknown"}`,
    `Risk Level: ${c.risk_level}`,
  ].join("\n");
}

function buildHealthKV(h: HealthStatus): string {
  return `Healthy: ${h.healthy ?? "unknown"}\nVersion: ${h.version ?? "unknown"}`;
}

function buildForensicSummaryKV(s: ForensicSummary): string {
  return [
    `Total Audit Events: ${s.total_audit_events}`,
    `Unique Actors: ${s.unique_actors}`,
    `Unique IPs: ${s.unique_ips}`,
    `Suspicious Pattern Detected: ${s.suspicious_pattern_detected}`,
    `Window Start: ${s.window_start}`,
    `Window End: ${s.window_end}`,
  ].join("\n");
}

function buildHints(
  params: JwtSigningKeyAuditParams,
  compliance: ComplianceSummary,
  policyViolations: PolicyViolation[],
  healthStatus: HealthStatus,
  legacyAgeDays: number | null,
  forensicSummary: ForensicSummary | null,
): string[] {
  const hints: string[] = [
    "SigningKey status values: 'active' = currently used to sign tokens; 'legacy' = still accepted for verification but no longer used to sign new tokens; 'revoked' = fully decommissioned.",
    "The rotation policy default is 90 days. Keys older than max_key_age_days are non-compliant regardless of their current status.",
    "The legacy key endpoint (/signing-keys/legacy) returns the previously active key retained for a grace period of up to 7 days after rotation. After 7 days it should be deleted to minimize attack surface.",
    "SigningKey records expose created_at but not deactivated_at or rotation_reason. Full rotation history cannot be reconstructed from API data alone and must be supplemented with external change management records.",
    "Auth audit logs cannot be filtered by signing key ID. Emergency forensics relies on action field keyword matching (e.g., 'token', 'sign'), not direct key attribution.",
    "No API-level grace period state exists between 'active' and deleted. The 7-day legacy window must be tracked in external ticketing or calendar systems.",
  ];
  if (policyViolations.length > 0) {
    hints.push(`${compliance.policy_violation_count} key(s) exceed the ${params.max_key_age_days}-day rotation policy and require immediate rotation.`);
  }
  if (healthStatus.healthy === false) {
    hints.push("Auth service health check FAILED. Investigate service status before proceeding with key rotation to avoid compounding an active outage.");
  }
  if (legacyAgeDays !== null && legacyAgeDays > 7) {
    hints.push(`Legacy key has been in the legacy state for more than 7 days (${legacyAgeDays} days). It should be deleted immediately to close the residual attack surface.`);
  }
  if (params.rotation_mode === "emergency" && forensicSummary !== null) {
    if (forensicSummary.suspicious_pattern_detected) {
      hints.push("Suspicious token-related events detected in the audit log during the compromise window. Manual review required to determine whether tokens were forged using the compromised key.");
    }
    if (forensicSummary.total_audit_events === 0) {
      hints.push("No audit events found in the specified compromise window. Verify that compromise_window_start and compromise_window_end cover the correct time range.");
    }
  }
  if (compliance.active_keys === 0) {
    hints.push("WARNING: No active signing keys found. The auth service cannot issue new JWT tokens. A new signing key must be created immediately.");
  }
  return hints;
}

// ─── Handler ──────────────────────────────────────────────────────

export const jwtSigningKeyAuditHandler= async (rawParams: Record<string, unknown>, ctx: ToolContext<SupabaseProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as JwtSigningKeyAuditParams;

  // Step 1: Fetch c1 + c4 in parallel
  const [c1Result, c4Result] = await Promise.allSettled([
    fetchSigningKeys(ctx, params.project_ref),
    fetchAuthHealth(params.project_ref),
  ]);

  if (c1Result.status === "rejected") throw c1Result.reason as Error;
  const allKeys = c1Result.value;
  if (allKeys.length === 0) throw noDataError("SigningKey", "project signing keys");
  const healthStatus = c4Result.status === "fulfilled" ? c4Result.value : { healthy: null, version: null };

  // Fetch c2 + c3 in parallel (after c1)
  const [c2Result, c3Result] = await Promise.allSettled([
    params.key_id ? fetchSigningKey(ctx, params.project_ref, params.key_id) : Promise.resolve(null),
    fetchLegacyKey(ctx, params.project_ref),
  ]);
  const keyDetail = c2Result.status === "fulfilled" ? c2Result.value : null;
  const legacyKey = c3Result.status === "fulfilled" ? c3Result.value : null;

  // Step 2: Transform t1-t5
  const keysWithAge = computeAgedKeys(allKeys);
  const policyViolations = filterViolations(keysWithAge, params.max_key_age_days);
  const enrichedKeys = enrichWithDetail(keysWithAge, keyDetail);
  const { fullInventory, legacyAgeDays } = enrichWithLegacy(enrichedKeys, legacyKey);

  // Step 3: t6-t9
  const compliance = computeCompliance(fullInventory, policyViolations, healthStatus);
  let forensicEvents: AuditEvent[] | null = null;
  let forensicSummary: ForensicSummary | null = null;
  if (params.rotation_mode === "emergency") {
    const rawEvents = await fetchAuditLog(params.project_ref, params.compromise_window_start, params.compromise_window_end);
    forensicEvents = processForensicEvents(rawEvents, params.compromise_window_start, params.compromise_window_end);
    forensicSummary = computeForensicSummary(forensicEvents, params.compromise_window_start, params.compromise_window_end ?? new Date().toISOString());
  }

  // Step 4: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const shownKeys = fullInventory.slice(0, maxResults);

  const inventoryHeaders = ["Key ID", "Algorithm", "Status", "Age (days)", "Is Legacy", "Policy Compliant"];
  const inventoryRows: Record<string, string>[] = shownKeys.map(k => ({
    "Key ID": k.id,
    "Algorithm": k.algorithm,
    "Status": k.status,
    "Age (days)": String(k.age_days),
    "Is Legacy": String(k.is_legacy ?? false),
    "Policy Compliant": k.age_days <= params.max_key_age_days ? "Yes" : "No",
  }));

  const violationHeaders = ["Key ID", "Algorithm", "Status", "Age (days)", "Days Over Limit"];
  const violationRows: Record<string, string>[] = policyViolations.map(v => ({
    "Key ID": v.id,
    "Algorithm": v.algorithm,
    "Status": v.status,
    "Age (days)": String(v.age_days),
    "Days Over Limit": String(v.days_over_limit),
  }));

  const contextLine = `JWT signing key audit for project ${params.project_ref} — mode: ${params.rotation_mode} — ${compliance.total_keys} keys found, ${compliance.policy_violation_count} policy violations, risk level: ${compliance.risk_level}`;
  const parts: string[] = [
    contextLine,
    "\n## JWT Signing Key Inventory",
    formatCSV(inventoryHeaders, inventoryRows),
    "\n## Compliance Summary",
    buildComplianceKV(compliance),
    "\n## Policy Violations",
    policyViolations.length > 0 ? formatCSV(violationHeaders, violationRows) : "No policy violations found.",
    "\n## Auth Service Health",
    buildHealthKV(healthStatus),
  ];

  if (params.rotation_mode === "emergency" && forensicEvents !== null && forensicSummary !== null) {
    const forensicHeaders = ["Timestamp", "Actor ID", "Action", "IP Address"];
    const forensicRows: Record<string, string>[] = forensicEvents.slice(0, maxResults).map(e => ({
      "Timestamp": e.created_at,
      "Actor ID": e.actor_id,
      "Action": e.action,
      "IP Address": e.ip_address,
    }));
    parts.push("\n## Emergency Forensics: Audit Log", formatCSV(forensicHeaders, forensicRows));
    parts.push("\n## Emergency Forensics: Summary", buildForensicSummaryKV(forensicSummary));
  }

  const content = parts.join("\n");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, fullInventory.length, shownKeys.length, 0);

  // Step 5: Hints
  const hints = buildHints(params, compliance, policyViolations, healthStatus, legacyAgeDays, forensicSummary);

  return { content: trimmed, hints, pagination };
};

void JwtSigningKeyAuditInput;
