import type { ToolContext } from "@hugr/kernel/tool";
import type { ToolResult } from "../../types/index.js";
import type { SupabaseProvider } from "../../adapter/client.js";
import { AccessPostureSnapshotInput } from "./schema.js";
import type {
  AccessPostureSnapshotParams,
  ApiKey,
  NetworkRestrictionResponse,
  NetworkRestrictionEntry,
  SslEnforcementResponse,
  SslPolicy,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/supabase-output.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchApiKeys(ctx: ToolContext<SupabaseProvider>, ref: string): Promise<ApiKey[]> {
  return ctx.provider.supabase.get<ApiKey[]>(`/v1/projects/${ref}/api-keys`);
}

async function fetchNetworkRestrictions(
  ctx: ToolContext<SupabaseProvider>,
  ref: string,
): Promise<NetworkRestrictionResponse> {
  return ctx.provider.supabase.get<NetworkRestrictionResponse>(
    `/v1/projects/${ref}/network-restrictions`,
  );
}

async function fetchSslEnforcement(
  ctx: ToolContext<SupabaseProvider>,
  ref: string,
): Promise<SslEnforcementResponse> {
  return ctx.provider.supabase.get<SslEnforcementResponse>(
    `/v1/projects/${ref}/ssl-enforcement`,
  );
}

// ─── Derive helpers ───────────────────────────────────────────────

function deriveNetworkRestrictions(
  netData: NetworkRestrictionResponse,
): NetworkRestrictionEntry[] {
  return (netData.allowed_ipv4_cidrs ?? []).map((cidr) => ({
    cidr,
    status: netData.status ?? "unknown",
  }));
}

function deriveSslPolicy(sslData: SslEnforcementResponse): SslPolicy {
  const currentEnabled = sslData.currentConfig?.database?.enabled ?? false;
  const requestedEnabled = sslData.requestedConfig?.database?.enabled;
  return {
    ssl_enabled: currentEnabled,
    applied_successfully: sslData.appliedSuccessfully ?? false,
    pending_change: requestedEnabled !== currentEnabled,
  };
}

// ─── Handler ─────────────────────────────────────────────────────

export const accessPostureSnapshotHandler= async (rawParams: Record<string, unknown>, ctx: ToolContext<SupabaseProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as AccessPostureSnapshotParams;

  // ── Step 1: Fetch (Tier B — Promise.allSettled) ─────────────
  const [r1, r2, r3] = await Promise.allSettled([
    fetchApiKeys(ctx, params.project_ref),
    fetchNetworkRestrictions(ctx, params.project_ref),
    fetchSslEnforcement(ctx, params.project_ref),
  ]);

  // FAIL_FAST: all three calls are CRITICAL
  if (r1.status === "rejected") throw r1.reason;
  if (r2.status === "rejected") throw r2.reason;
  if (r3.status === "rejected") throw r3.reason;

  // ── Step 2: Transform ───────────────────────────────────────
  // t1: extract + sort API keys by name ASC (created_at not available from API)
  const apiKeys: ApiKey[] = [...r1.value].sort((a, b) =>
    a.name.localeCompare(b.name),
  );

  // t2: extract network restriction entries
  const networkRestrictions: NetworkRestrictionEntry[] = deriveNetworkRestrictions(r2.value);

  // t3: extract SSL policy fields
  const sslPolicy: SslPolicy = deriveSslPolicy(r3.value);

  // t4: summary counters
  const apiKeyCount = apiKeys.length;
  const serviceRoleCount = apiKeys.filter((k) => k.type === "service_role").length;
  const cidrCount = networkRestrictions.length;
  const sslStatus = sslPolicy.ssl_enabled ? "ENABLED" : "DISABLED";

  // ── Step 3: Format output ───────────────────────────────────
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");

  // INV-S002: Never include full api_key in output — only show name, type, prefix
  const keyHeaders = ["Name", "Type", "Prefix", "Description"];
  const keyRows: Record<string, string>[] = apiKeys.slice(0, maxResults).map((k) => ({
    "Name": k.name,
    "Type": k.type,
    "Prefix": k.prefix ?? "N/A",
    "Description": k.description ?? "",
  }));

  const netHeaders = ["CIDR Block", "Status"];
  const netRows: Record<string, string>[] = networkRestrictions.map((n) => ({
    "CIDR Block": n.cidr,
    "Status": n.status,
  }));

  const sslSection = [
    `ssl_enabled: ${String(sslPolicy.ssl_enabled)}`,
    `applied_successfully: ${String(sslPolicy.applied_successfully)}`,
    `pending_change: ${String(sslPolicy.pending_change)}`,
  ].join("\n");

  const contextLine =
    `Security posture snapshot for project ${params.project_ref}: ` +
    `${apiKeyCount} API key(s), ${cidrCount} network restriction rule(s), ` +
    `SSL enforcement ${sslStatus}.`;

  const content = [
    contextLine,
    "",
    "## API Keys",
    formatCSV(keyHeaders, keyRows),
    "",
    "## Network Restrictions",
    formatCSV(netHeaders, netRows),
    "",
    "## SSL Enforcement",
    sslSection,
  ].join("\n");

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, apiKeyCount, keyRows.length, 0,
  );

  // ── Step 4: Hints ───────────────────────────────────────────
  const hints: string[] = [
    "API key types: 'anon' (client-side, public), 'service_role' (server-side, privileged — never expose in client code), 'custom' (user-defined).",
    "Network restrictions with an empty CIDR allowlist means all IP addresses are permitted to connect to the project database.",
    "SSL enforcement enabled = all database connections must use TLS; disabled = unencrypted connections are permitted.",
  ];

  if (serviceRoleCount > 0) {
    hints.push(
      `Project has ${serviceRoleCount} service_role key(s). Verify these are not exposed in client-side environments or public repositories.`,
    );
  }
  if (cidrCount === 0) {
    hints.push(
      "No network restrictions are configured. All IP addresses can connect to the database — consider adding CIDR allowlist rules for production environments.",
    );
  }
  if (!sslPolicy.ssl_enabled) {
    hints.push(
      "SSL enforcement is currently DISABLED. Unencrypted database connections are permitted — enable SSL enforcement to meet security compliance requirements.",
    );
  }
  if (sslPolicy.pending_change) {
    hints.push(
      "SSL enforcement has a pending configuration change (requestedConfig differs from currentConfig) that has not yet been applied.",
    );
  }

  // ── Step 5: Return ──────────────────────────────────────────
  return { content: trimmed, hints, pagination };
};

void AccessPostureSnapshotInput;
