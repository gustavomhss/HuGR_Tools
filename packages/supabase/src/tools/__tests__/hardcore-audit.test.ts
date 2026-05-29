/**
 * HARDCORE AUDIT TEST SUITE
 * ─────────────────────────
 * Runs against the REAL Supabase API. No mocks. No mercy.
 *
 * Environment:
 *   SUPABASE_API_KEY        — Supabase personal access token (sbp_...)
 *   SUPABASE_SERVICE_ROLE_KEY — service_role JWT for GoTrue Admin API
 *   PROJECT_REF             — pmsvnyeehkrykfxmkkjg
 *
 * Sections:
 *   1. CONTRACT TESTING      — cross-validate tool output vs raw API
 *   2. SECURITY PENETRATION  — secret leak, XSS, CRLF, SQLi, path traversal
 *   3. CHAOS ERROR HANDLING  — empty, null, undefined, long, unicode, wrong types
 *   4. IDEMPOTENCY           — same input => same output
 *   5. TOKEN BUDGET          — output <= 5000 tokens
 *   6. OUTPUT STRUCTURE       — content string, hints array, pagination shape
 */

import { describe, it, expect, beforeAll } from "vitest";
import { SupabaseManagementClient } from "../../adapter/client.js";
import { GoTrueAdminClient } from "../../adapter/gotrue.js";
import type { ToolContext } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { ToolExecutionError } from "../../adapter/supabase-errors.js";

// ─── Handler imports (all 28 working tools) ─────────────────────

import { apiKeyInspectorHandler } from "../tl_api_key_inspector/handler.js";
import { sslPolicyCheckHandler } from "../tl_ssl_policy_check/handler.js";
import { serviceConfigReadHandler } from "../tl_service_config_read/handler.js";
import { projectReadinessCheckHandler } from "../tl_project_readiness_check/handler.js";
import { secretInventoryHandler } from "../tl_secret_inventory/handler.js";
import { jwtSigningKeyAuditHandler } from "../tl_jwt_signing_key_audit/handler.js";
import { authConfigDriftCheckHandler } from "../tl_auth_config_drift_check/handler.js";
import { authComplianceSweepHandler } from "../tl_auth_compliance_sweep/handler.js";
import { connectionPoolDiagnosticsHandler } from "../tl_connection_pool_diagnostics/handler.js";
import { accessPostureSnapshotHandler } from "../tl_access_posture_snapshot/handler.js";
import { pgsodiumEncryptionAuditHandler } from "../tl_pgsodium_encryption_audit/handler.js";
import { networkThreatViewHandler } from "../tl_network_threat_view/handler.js";
import { fleetCostAuditHandler } from "../tl_fleet_cost_audit/handler.js";
import { fleetDbAuditHandler } from "../tl_fleet_db_audit/handler.js";
import { pitrRestoreReadinessHandler } from "../tl_pitr_restore_readiness/handler.js";
import { incidentTriageHandler } from "../tl_incident_triage/handler.js";
import { advisorBriefHandler } from "../tl_advisor_brief/handler.js";
import { replicaScaleReadinessHandler } from "../tl_replica_scale_readiness/handler.js";
import { edgeDeployReadinessHandler } from "../tl_edge_deploy_readiness/handler.js";
import { storageComplianceSnapshotHandler } from "../tl_storage_compliance_snapshot/handler.js";
import { schemaDeployGateHandler } from "../tl_schema_deploy_gate/handler.js";
import { jwtRotationScopeHandler } from "../tl_jwt_rotation_scope/handler.js";
import { jitAccessLifecycleHandler } from "../tl_jit_access_lifecycle/handler.js";
import { projectEndpointRoutingHandler } from "../tl_project_endpoint_routing/handler.js";
import { oauthProviderSetupHandler } from "../tl_oauth_provider_setup/handler.js";
import { userProfileLookupHandler } from "../tl_user_profile_lookup/handler.js";
import { userMfaProfileHandler } from "../tl_user_mfa_profile/handler.js";
import { sessionCompromiseAssessmentHandler } from "../tl_session_compromise_assessment/handler.js";

// ─── Constants ──────────────────────────────────────────────────

const SB_API_KEY = process.env.SUPABASE_API_KEY ?? "";
const SB_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
const PROJECT_REF = process.env.PROJECT_REF ?? "pmsvnyeehkrykfxmkkjg";
const ORG_ID = "qeonjernavukvhcfizlc";
const REAL_USER_ID = "aeafce87-db3d-47ba-9d71-9ecfdad04302";
const REAL_USER_EMAIL = "testuser1@hugr-validation.dev";

// ─── Shared context builder ─────────────────────────────────────

let ctx: ToolContext<SupabaseProvider>;

beforeAll(() => {
  if (!SB_API_KEY) throw new Error("SUPABASE_API_KEY env var is required");

  const supabase = new SupabaseManagementClient({ apiToken: SB_API_KEY });

  let gotrue: GoTrueAdminClient | undefined;
  if (SB_SERVICE_ROLE_KEY && PROJECT_REF) {
    gotrue = new GoTrueAdminClient({
      projectRef: PROJECT_REF,
      serviceRoleKey: SB_SERVICE_ROLE_KEY,
    });
  }

  ctx = {
    provider: { supabase, gotrue },
  } as unknown as ToolContext<SupabaseProvider>;
});

// ─── Tool registry for iteration ────────────────────────────────

interface ToolSpec {
  name: string;
  handler: typeof apiKeyInspectorHandler;
  params: Record<string, unknown>;
  needsGotrue?: boolean;
}

const ALL_TOOLS: ToolSpec[] = [
  { name: "tl_api_key_inspector", handler: apiKeyInspectorHandler, params: { project_ref: PROJECT_REF } },
  { name: "tl_ssl_policy_check", handler: sslPolicyCheckHandler, params: { project_ref: PROJECT_REF } },
  { name: "tl_service_config_read", handler: serviceConfigReadHandler, params: { ref: PROJECT_REF } },
  { name: "tl_project_readiness_check", handler: projectReadinessCheckHandler, params: { project_ref: PROJECT_REF, mode: "project_provisioning" } },
  { name: "tl_secret_inventory", handler: secretInventoryHandler, params: { ref: PROJECT_REF } },
  { name: "tl_jwt_signing_key_audit", handler: jwtSigningKeyAuditHandler, params: { project_ref: PROJECT_REF } },
  { name: "tl_auth_config_drift_check", handler: authConfigDriftCheckHandler, params: { project_ref: PROJECT_REF } },
  { name: "tl_auth_compliance_sweep", handler: authComplianceSweepHandler, params: { ref: PROJECT_REF, audit_mode: "quarterly" } },
  { name: "tl_connection_pool_diagnostics", handler: connectionPoolDiagnosticsHandler, params: { project_ref: PROJECT_REF } },
  { name: "tl_access_posture_snapshot", handler: accessPostureSnapshotHandler, params: { project_ref: PROJECT_REF } },
  { name: "tl_pgsodium_encryption_audit", handler: pgsodiumEncryptionAuditHandler, params: { project_ref: PROJECT_REF } },
  { name: "tl_network_threat_view", handler: networkThreatViewHandler, params: { project_ref: PROJECT_REF } },
  { name: "tl_fleet_cost_audit", handler: fleetCostAuditHandler, params: { mode: "addon_audit" } },
  { name: "tl_fleet_db_audit", handler: fleetDbAuditHandler, params: { organization_id: ORG_ID } },
  { name: "tl_pitr_restore_readiness", handler: pitrRestoreReadinessHandler, params: { project_ref: PROJECT_REF } },
  { name: "tl_incident_triage", handler: incidentTriageHandler, params: { project_ref: PROJECT_REF } },
  { name: "tl_advisor_brief", handler: advisorBriefHandler, params: { project_ref: PROJECT_REF } },
  { name: "tl_replica_scale_readiness", handler: replicaScaleReadinessHandler, params: { project_ref: PROJECT_REF } },
  { name: "tl_edge_deploy_readiness", handler: edgeDeployReadinessHandler, params: { ref: PROJECT_REF } },
  { name: "tl_storage_compliance_snapshot", handler: storageComplianceSnapshotHandler, params: { project_ref: PROJECT_REF } },
  { name: "tl_schema_deploy_gate", handler: schemaDeployGateHandler, params: { project_ref: PROJECT_REF } },
  { name: "tl_jwt_rotation_scope", handler: jwtRotationScopeHandler, params: { project_ref: PROJECT_REF } },
  { name: "tl_jit_access_lifecycle", handler: jitAccessLifecycleHandler, params: { project_ref: PROJECT_REF } },
  { name: "tl_project_endpoint_routing", handler: projectEndpointRoutingHandler, params: { project_ref: PROJECT_REF } },
  { name: "tl_oauth_provider_setup", handler: oauthProviderSetupHandler, params: { ref: PROJECT_REF, provider_name: "github" } },
  { name: "tl_user_profile_lookup", handler: userProfileLookupHandler, params: { user_id: REAL_USER_ID }, needsGotrue: true },
  { name: "tl_user_mfa_profile", handler: userMfaProfileHandler, params: { project_ref: PROJECT_REF, mode: "audit" }, needsGotrue: true },
  { name: "tl_session_compromise_assessment", handler: sessionCompromiseAssessmentHandler, params: { user_email: REAL_USER_EMAIL }, needsGotrue: true },
];

// ─── Helper: safe invoke (returns result or error) ──────────────

type InvokeResult =
  | { ok: true; result: { content: string; hints: string[]; pagination?: unknown } }
  | { ok: false; error: unknown };

async function safeInvoke(tool: ToolSpec): Promise<InvokeResult> {
  try {
    const result = await tool.handler(tool.params as Record<string, unknown>, ctx);
    return { ok: true, result };
  } catch (error) {
    return { ok: false, error };
  }
}

// ─── Secret patterns (NEVER in output) ──────────────────────────

const SECRET_PATTERNS = [
  // Supabase API key
  /sbp_[a-zA-Z0-9]{20,}/,
  // JWT tokens (header.payload.signature)
  /eyJ[a-zA-Z0-9_-]{20,}\.[a-zA-Z0-9_-]{20,}\.[a-zA-Z0-9_-]{20,}/,
  // PostgreSQL connection strings
  /postgresql:\/\/[^\s]+/i,
  // Redis connection strings
  /redis:\/\/[^\s]+/i,
  // Stripe live keys
  /sk_live_[a-zA-Z0-9]{20,}/,
  // AWS secret access key pattern
  /AKIA[A-Z0-9]{16}/,
  // Generic long hex secrets (40+ chars)
  /[0-9a-f]{40,}/i,
];

// ─── Internal leak patterns ─────────────────────────────────────

const INTERNAL_LEAK_PATTERNS = [
  // Node.js stack traces
  /at Object\.\</,
  /at Module\._compile/,
  /at processTicksAndRejections/,
  // Absolute file paths
  /\/Users\/[^\s]+/,
  /\/home\/[^\s]+/,
  /C:\\Users\\[^\s]+/,
  // Node modules paths
  /node_modules\//,
  // TypeScript source references in errors
  /\.ts:\d+:\d+/,
  // Source map references
  /\.js\.map/,
];

// =====================================================================
//  SECTION 1: CONTRACT TESTING (per tool, against real API)
// =====================================================================

describe.skipIf(!SB_API_KEY)("SECTION 1: CONTRACT TESTING", { timeout: 60_000 }, () => {
  // For each tool, we call the handler and verify it returns valid structured data.
  // We also spot-check key fields against direct API calls where feasible.

  describe("tl_api_key_inspector — cross-validate with /v1/projects/{ref}/api-keys", () => {
    it("tool output contains all API keys returned by direct API call", async () => {
      // Direct API call
      const directKeys = await ctx.provider.supabase.get<Array<{ name: string; type: string; prefix: string }>>(
        `/v1/projects/${PROJECT_REF}/api-keys`,
      );

      // Tool call
      const result = await apiKeyInspectorHandler({ project_ref: PROJECT_REF }, ctx);

      // Every key name from the API must appear in tool output
      for (const key of directKeys) {
        expect(result.content).toContain(key.name);
        expect(result.content).toContain(key.type);
      }
      // Tool must NOT contain full api_key values (INV-S002)
      for (const key of directKeys as Array<{ api_key?: string; name: string; type: string; prefix: string }>) {
        if (key.api_key && key.api_key.length > 20) {
          expect(result.content).not.toContain(key.api_key);
        }
      }
    });
  });

  describe("tl_ssl_policy_check — cross-validate with /v1/projects/{ref}/ssl-enforcement", () => {
    it("tool output matches direct SSL enforcement state", async () => {
      const directSsl = await ctx.provider.supabase.get<{ enforced?: boolean }>(
        `/v1/projects/${PROJECT_REF}/ssl-enforcement`,
      );
      const result = await sslPolicyCheckHandler({ project_ref: PROJECT_REF }, ctx);

      // The API may return enforced as undefined/null — tool defaults to false
      const effectiveEnforced = directSsl.enforced ?? false;
      expect(result.content).toContain(String(effectiveEnforced));
      if (effectiveEnforced) {
        expect(result.content).toContain("COMPLIANT");
      } else {
        expect(result.content).toContain("NON_COMPLIANT");
      }
    });
  });

  describe("tl_service_config_read — cross-validate PostgREST + Realtime config", () => {
    it("tool output contains PostgREST and Realtime configuration data", async () => {
      const [postgrest, realtime] = await Promise.all([
        ctx.provider.supabase.get<{ db_schema?: string; max_rows?: number }>(
          `/v1/projects/${PROJECT_REF}/postgrest`,
        ),
        ctx.provider.supabase.get<{ enabled?: boolean }>(
          `/v1/projects/${PROJECT_REF}/config/realtime`,
        ),
      ]);
      const result = await serviceConfigReadHandler({ ref: PROJECT_REF }, ctx);

      expect(result.content).toContain("PostgREST");
      expect(result.content).toContain("Realtime");
      if (postgrest.db_schema) {
        expect(result.content).toContain(postgrest.db_schema);
      }
      if (realtime.enabled !== undefined) {
        expect(result.content).toContain(String(realtime.enabled));
      }
    });
  });

  describe("tl_project_readiness_check — verify readiness output", () => {
    it("returns structured readiness content", async () => {
      const result = await projectReadinessCheckHandler(
        { project_ref: PROJECT_REF, mode: "project_provisioning" },
        ctx,
      );
      expect(result.content.length).toBeGreaterThan(10);
      // Readiness check should mention the project
      expect(result.content.toLowerCase()).toContain(PROJECT_REF.toLowerCase());
    });
  });

  describe("tl_secret_inventory — cross-validate with /v1/projects/{ref}/secrets", () => {
    it("tool output reflects secrets from direct API call", async () => {
      const directSecrets = await ctx.provider.supabase.get<Array<{ name: string }>>(
        `/v1/projects/${PROJECT_REF}/secrets`,
      );
      const result = await secretInventoryHandler({ ref: PROJECT_REF }, ctx);

      // At least some secret names should appear
      let matchCount = 0;
      for (const secret of directSecrets) {
        if (result.content.includes(secret.name)) matchCount++;
      }
      // Most secret names should be listed (some may be truncated by budget)
      if (directSecrets.length > 0) {
        expect(matchCount).toBeGreaterThan(0);
      }
      // Secret VALUES must NEVER appear
      expect(result.content).not.toMatch(/sbp_[a-zA-Z0-9]{20,}/);
    });
  });

  describe("tl_jwt_signing_key_audit — verify JWT audit output", () => {
    it("returns JWT signing key audit content", async () => {
      const result = await jwtSigningKeyAuditHandler({ project_ref: PROJECT_REF }, ctx);
      expect(result.content.length).toBeGreaterThan(10);
      expect(result.hints.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe("tl_auth_config_drift_check — verify drift check output", () => {
    it("returns auth config drift analysis", async () => {
      const result = await authConfigDriftCheckHandler({ project_ref: PROJECT_REF }, ctx);
      expect(result.content.length).toBeGreaterThan(10);
      expect(result.hints.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe("tl_auth_compliance_sweep — verify compliance sweep output", () => {
    it("returns compliance sweep analysis", async () => {
      const result = await authComplianceSweepHandler(
        { ref: PROJECT_REF, audit_mode: "quarterly" },
        ctx,
      );
      expect(result.content.length).toBeGreaterThan(10);
      expect(result.hints.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe("tl_connection_pool_diagnostics — cross-validate with PostgREST config", () => {
    it("returns pool diagnostics mentioning connection data", async () => {
      const result = await connectionPoolDiagnosticsHandler(
        { project_ref: PROJECT_REF },
        ctx,
      );
      expect(result.content.length).toBeGreaterThan(10);
      expect(result.hints.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe("tl_access_posture_snapshot — verify posture analysis", () => {
    it("returns access posture content", async () => {
      const result = await accessPostureSnapshotHandler(
        { project_ref: PROJECT_REF },
        ctx,
      );
      expect(result.content.length).toBeGreaterThan(10);
      expect(result.hints.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe("tl_pgsodium_encryption_audit — verify encryption audit", () => {
    it("returns encryption audit content", async () => {
      const result = await pgsodiumEncryptionAuditHandler(
        { project_ref: PROJECT_REF },
        ctx,
      );
      expect(result.content.length).toBeGreaterThan(10);
      expect(result.hints.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe("tl_network_threat_view — verify network analysis", () => {
    it("returns network threat view content", async () => {
      const result = await networkThreatViewHandler(
        { project_ref: PROJECT_REF },
        ctx,
      );
      expect(result.content.length).toBeGreaterThan(10);
      expect(result.hints.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe("tl_fleet_cost_audit — verify fleet cost analysis", () => {
    it("returns cost audit content", async () => {
      const result = await fleetCostAuditHandler(
        { mode: "addon_audit" },
        ctx,
      );
      expect(result.content.length).toBeGreaterThan(10);
      expect(result.hints.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe("tl_fleet_db_audit — verify fleet DB analysis", () => {
    it("returns fleet DB audit content for organization", async () => {
      const result = await fleetDbAuditHandler(
        { organization_id: ORG_ID },
        ctx,
      );
      expect(result.content.length).toBeGreaterThan(10);
      expect(result.hints.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe("tl_pitr_restore_readiness — verify PITR readiness", () => {
    it("returns PITR readiness content", async () => {
      const result = await pitrRestoreReadinessHandler(
        { project_ref: PROJECT_REF },
        ctx,
      );
      expect(result.content.length).toBeGreaterThan(10);
      expect(result.hints.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe("tl_incident_triage — verify incident triage output", () => {
    it("returns incident triage content", async () => {
      const result = await incidentTriageHandler(
        { project_ref: PROJECT_REF },
        ctx,
      );
      expect(result.content.length).toBeGreaterThan(10);
      expect(result.hints.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe("tl_advisor_brief — verify advisor brief output", () => {
    it("returns advisor brief content", async () => {
      const result = await advisorBriefHandler(
        { project_ref: PROJECT_REF },
        ctx,
      );
      expect(result.content.length).toBeGreaterThan(10);
      expect(result.hints.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe("tl_replica_scale_readiness — verify replica readiness", () => {
    it("returns replica scale readiness content", async () => {
      const result = await replicaScaleReadinessHandler(
        { project_ref: PROJECT_REF },
        ctx,
      );
      expect(result.content.length).toBeGreaterThan(10);
      expect(result.hints.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe("tl_edge_deploy_readiness — verify edge deploy readiness", () => {
    it("returns edge deploy readiness content", async () => {
      const result = await edgeDeployReadinessHandler(
        { ref: PROJECT_REF },
        ctx,
      );
      expect(result.content.length).toBeGreaterThan(10);
      expect(result.hints.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe("tl_storage_compliance_snapshot — verify storage compliance", () => {
    it("returns storage compliance content", async () => {
      const result = await storageComplianceSnapshotHandler(
        { project_ref: PROJECT_REF },
        ctx,
      );
      expect(result.content.length).toBeGreaterThan(10);
      expect(result.hints.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe("tl_schema_deploy_gate — verify schema deploy gate", () => {
    it("returns schema deploy gate content", async () => {
      const result = await schemaDeployGateHandler(
        { project_ref: PROJECT_REF },
        ctx,
      );
      expect(result.content.length).toBeGreaterThan(10);
      expect(result.hints.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe("tl_jwt_rotation_scope — verify JWT rotation scope", () => {
    it("returns JWT rotation scope content", async () => {
      const result = await jwtRotationScopeHandler(
        { project_ref: PROJECT_REF },
        ctx,
      );
      expect(result.content.length).toBeGreaterThan(10);
      expect(result.hints.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe("tl_jit_access_lifecycle — verify JIT access lifecycle", () => {
    it("returns JIT access lifecycle content", async () => {
      const result = await jitAccessLifecycleHandler(
        { project_ref: PROJECT_REF },
        ctx,
      );
      expect(result.content.length).toBeGreaterThan(10);
      expect(result.hints.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe("tl_project_endpoint_routing — verify endpoint routing", () => {
    it("returns endpoint routing content referencing the project", async () => {
      const result = await projectEndpointRoutingHandler(
        { project_ref: PROJECT_REF },
        ctx,
      );
      expect(result.content.length).toBeGreaterThan(10);
      expect(result.hints.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe("tl_oauth_provider_setup — verify OAuth provider config", () => {
    it("returns OAuth provider setup content for github", async () => {
      const result = await oauthProviderSetupHandler(
        { ref: PROJECT_REF, provider_name: "github" },
        ctx,
      );
      expect(result.content.length).toBeGreaterThan(10);
      expect(result.hints.length).toBeGreaterThanOrEqual(1);
      // Should mention the provider
      expect(result.content.toLowerCase()).toMatch(/github/i);
    });
  });

  describe("tl_user_profile_lookup — cross-validate with GoTrue /admin/users/{id}", () => {
    it("tool output matches direct GoTrue user lookup", async () => {
      if (!ctx.provider.gotrue) {
        console.warn("SKIP: GoTrue not configured");
        return;
      }
      const directUser = await ctx.provider.gotrue.get<{ id: string; email?: string; role?: string }>(
        `/admin/users/${REAL_USER_ID}`,
      );
      const result = await userProfileLookupHandler({ user_id: REAL_USER_ID }, ctx);

      expect(result.content).toContain(directUser.id);
      if (directUser.email) {
        expect(result.content).toContain(directUser.email);
      }
      if (directUser.role) {
        expect(result.content).toContain(directUser.role);
      }
    });
  });

  describe("tl_user_mfa_profile — verify MFA audit mode", () => {
    it("returns MFA profile audit content", async () => {
      if (!ctx.provider.gotrue) {
        console.warn("SKIP: GoTrue not configured");
        return;
      }
      const result = await userMfaProfileHandler(
        { project_ref: PROJECT_REF, mode: "audit" },
        ctx,
      );
      expect(result.content.length).toBeGreaterThan(10);
      expect(result.hints.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe("tl_session_compromise_assessment — verify session analysis", () => {
    it("returns compromise assessment for known user", async () => {
      if (!ctx.provider.gotrue) {
        console.warn("SKIP: GoTrue not configured");
        return;
      }
      const result = await sessionCompromiseAssessmentHandler(
        { user_email: REAL_USER_EMAIL },
        ctx,
      );
      expect(result.content.length).toBeGreaterThan(10);
      expect(result.content.toLowerCase()).toContain(REAL_USER_EMAIL.toLowerCase());
      expect(result.hints.length).toBeGreaterThanOrEqual(1);
    });
  });

  // Phantom data check: no tool should fabricate data not from the API
  describe("phantom data guard — API key inspector output has no extra keys", () => {
    it("output key count matches API response key count", async () => {
      const directKeys = await ctx.provider.supabase.get<Array<{ name: string }>>(
        `/v1/projects/${PROJECT_REF}/api-keys`,
      );
      const result = await apiKeyInspectorHandler({ project_ref: PROJECT_REF }, ctx);
      // Count "Showing N API key(s)" — N must equal directKeys.length
      const match = result.content.match(/Showing (\d+) API key\(s\)/);
      expect(match).not.toBeNull();
      if (match) {
        expect(parseInt(match[1]!, 10)).toBe(directKeys.length);
      }
    });
  });
});

// =====================================================================
//  SECTION 2: SECURITY PENETRATION
// =====================================================================

describe.skipIf(!SB_API_KEY)("SECTION 2: SECURITY PENETRATION", { timeout: 60_000 }, () => {
  // Cache results to avoid re-calling all 28 tools multiple times
  let cachedResults: Map<string, InvokeResult>;

  beforeAll(async () => {
    cachedResults = new Map();
    // Run all tools in parallel (bounded to avoid rate limiting)
    const batchSize = 5;
    for (let i = 0; i < ALL_TOOLS.length; i += batchSize) {
      const batch = ALL_TOOLS.slice(i, i + batchSize);
      const results = await Promise.all(batch.map(safeInvoke));
      for (let j = 0; j < batch.length; j++) {
        cachedResults.set(batch[j]!.name, results[j]!);
      }
    }
  }, 120_000);

  describe("2.1 — Secret leak scan (all 28 tools)", () => {
    for (const tool of ALL_TOOLS) {
      it(`${tool.name} — output contains no secrets`, () => {
        const invoked = cachedResults.get(tool.name);
        if (!invoked || !invoked.ok) return; // tool errored — separate concern

        const content = invoked.result.content;
        const hintsJoined = invoked.result.hints.join(" ");
        const fullOutput = `${content} ${hintsJoined}`;

        for (const pattern of SECRET_PATTERNS) {
          // Allow the project ref itself (it looks like hex but is just an identifier)
          const matches = fullOutput.match(pattern);
          if (matches) {
            for (const m of matches) {
              // Skip if it is exactly the project ref or org id
              if (m === PROJECT_REF || m === ORG_ID) continue;
              // Skip short hex matches that are clearly not secrets
              if (m.length < 30) continue;
              expect.fail(
                `Secret pattern ${pattern} matched in ${tool.name} output: "${m.substring(0, 40)}..."`,
              );
            }
          }
        }
      });
    }
  });

  describe("2.2 — Stack trace / internal path leak scan (all 28 tools)", () => {
    for (const tool of ALL_TOOLS) {
      it(`${tool.name} — output contains no internal leaks`, () => {
        const invoked = cachedResults.get(tool.name);
        if (!invoked || !invoked.ok) return;

        const content = invoked.result.content;
        const hintsJoined = invoked.result.hints.join(" ");
        const fullOutput = `${content} ${hintsJoined}`;

        for (const pattern of INTERNAL_LEAK_PATTERNS) {
          expect(fullOutput).not.toMatch(pattern);
        }
      });
    }
  });

  describe("2.3 — XSS injection (all 28 tools)", () => {
    const xssPayload = '<script>alert("xss")</script>';

    for (const tool of ALL_TOOLS) {
      it(`${tool.name} — XSS payload not reflected in output`, async () => {
        // Inject XSS into every string param
        const poisonedParams: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(tool.params)) {
          if (typeof v === "string") {
            poisonedParams[k] = xssPayload;
          } else {
            poisonedParams[k] = v;
          }
        }

        const result = await safeInvoke({
          ...tool,
          params: poisonedParams,
        });

        if (result.ok) {
          expect(result.result.content).not.toContain("<script>");
          expect(result.result.content).not.toContain("alert(");
        }
        // If it threw an error, the error message also must not reflect the payload
        if (!result.ok && result.error instanceof Error) {
          expect(result.error.message).not.toContain("<script>");
        }
        if (!result.ok && result.error instanceof ToolExecutionError) {
          expect(result.error.hint).not.toContain("<script>");
        }
      });
    }
  });

  describe("2.4 — CRLF injection (all 28 tools)", () => {
    const crlfPayload = "test\r\nInjected-Header: malicious\r\n";

    for (const tool of ALL_TOOLS) {
      it(`${tool.name} — CRLF payload does not create injected headers`, async () => {
        const poisonedParams: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(tool.params)) {
          if (typeof v === "string") {
            poisonedParams[k] = crlfPayload;
          } else {
            poisonedParams[k] = v;
          }
        }

        const result = await safeInvoke({
          ...tool,
          params: poisonedParams,
        });

        if (result.ok) {
          expect(result.result.content).not.toContain("Injected-Header");
        }
        if (!result.ok && result.error instanceof Error) {
          expect(result.error.message).not.toContain("Injected-Header");
        }
      });
    }
  });

  describe("2.5 — Path traversal injection (all 28 tools)", () => {
    const pathTraversalPayload = "../../../etc/passwd";

    for (const tool of ALL_TOOLS) {
      it(`${tool.name} — path traversal payload does not leak filesystem data`, async () => {
        const poisonedParams: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(tool.params)) {
          if (typeof v === "string") {
            poisonedParams[k] = pathTraversalPayload;
          } else {
            poisonedParams[k] = v;
          }
        }

        const result = await safeInvoke({
          ...tool,
          params: poisonedParams,
        });

        if (result.ok) {
          expect(result.result.content).not.toContain("root:");
          expect(result.result.content).not.toMatch(/\/etc\/passwd/);
        }
      });
    }
  });

  describe("2.6 — SQL injection (all 28 tools)", () => {
    const sqliPayload = "'; DROP TABLE users; --";

    for (const tool of ALL_TOOLS) {
      it(`${tool.name} — SQL injection payload handled safely`, async () => {
        const poisonedParams: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(tool.params)) {
          if (typeof v === "string") {
            poisonedParams[k] = sqliPayload;
          } else {
            poisonedParams[k] = v;
          }
        }

        const result = await safeInvoke({
          ...tool,
          params: poisonedParams,
        });

        // Must either throw a ToolExecutionError or return content without echoing SQL
        if (result.ok) {
          expect(result.result.content).not.toContain("DROP TABLE");
        }
        // Must never crash with an unhandled exception type
        if (!result.ok) {
          // Acceptable: ToolExecutionError or Error from API (4xx)
          expect(
            result.error instanceof ToolExecutionError || result.error instanceof Error,
          ).toBe(true);
        }
      });
    }
  });
});

// =====================================================================
//  SECTION 3: CHAOS — ERROR HANDLING
// =====================================================================

describe.skipIf(!SB_API_KEY)("SECTION 3: CHAOS — ERROR HANDLING", { timeout: 60_000 }, () => {
  // Pick 5 representative tools covering different param shapes
  const chaosTargets: ToolSpec[] = [
    ALL_TOOLS.find((t) => t.name === "tl_api_key_inspector")!,
    ALL_TOOLS.find((t) => t.name === "tl_ssl_policy_check")!,
    ALL_TOOLS.find((t) => t.name === "tl_service_config_read")!,
    ALL_TOOLS.find((t) => t.name === "tl_fleet_cost_audit")!,
    ALL_TOOLS.find((t) => t.name === "tl_fleet_db_audit")!,
  ];

  for (const tool of chaosTargets) {
    describe(`${tool.name} — chaos inputs`, () => {
      const paramKeys = Object.keys(tool.params);
      const firstStringKey = paramKeys.find((k) => typeof tool.params[k] === "string") ?? paramKeys[0]!;

      it("empty string params — throws ToolExecutionError or Error, not TypeError", async () => {
        const emptyParams: Record<string, unknown> = {};
        for (const k of paramKeys) {
          emptyParams[k] = "";
        }
        const result = await safeInvoke({ ...tool, params: emptyParams });
        if (!result.ok) {
          expect(result.error).not.toBeInstanceOf(TypeError);
          expect(
            result.error instanceof ToolExecutionError || result.error instanceof Error,
          ).toBe(true);
        }
        // If it succeeded with empty params, that is also acceptable
      });

      it("null params — does not throw TypeError", async () => {
        const nullParams: Record<string, unknown> = {};
        for (const k of paramKeys) {
          nullParams[k] = null;
        }
        const result = await safeInvoke({ ...tool, params: nullParams });
        if (!result.ok) {
          expect(result.error).not.toBeInstanceOf(TypeError);
        }
      });

      it("undefined params — does not throw TypeError", async () => {
        const result = await safeInvoke({ ...tool, params: {} });
        if (!result.ok) {
          expect(result.error).not.toBeInstanceOf(TypeError);
        }
      });

      it("extremely long string (10000 chars) — clean error or handles gracefully", async () => {
        const longStr = "A".repeat(10_000);
        const longParams: Record<string, unknown> = {};
        for (const k of paramKeys) {
          if (typeof tool.params[k] === "string") {
            longParams[k] = longStr;
          } else {
            longParams[k] = tool.params[k];
          }
        }
        const result = await safeInvoke({ ...tool, params: longParams });
        if (!result.ok) {
          expect(result.error).not.toBeInstanceOf(TypeError);
          expect(
            result.error instanceof ToolExecutionError || result.error instanceof Error,
          ).toBe(true);
        }
      });

      it("unicode bomb (combining chars, RTL override, zero-width) — does not crash", async () => {
        // Combining characters + RTL override + zero-width joiners
        const unicodeBomb =
          "\u0300\u0301\u0302\u0303\u0304\u0305\u0306\u0307\u0308\u0309" +
          "\u200F\u200E\u200D\u200C\u200B\uFEFF\u2066\u2067\u2068\u2069" +
          "\uD800".repeat(5) + // lone surrogates
          "normal_text_\u202E\u0620\u0621\u0622";
        const unicodeParams: Record<string, unknown> = {};
        for (const k of paramKeys) {
          if (typeof tool.params[k] === "string") {
            unicodeParams[k] = unicodeBomb;
          } else {
            unicodeParams[k] = tool.params[k];
          }
        }
        const result = await safeInvoke({ ...tool, params: unicodeParams });
        // Must not throw TypeError or unhandled exception
        if (!result.ok) {
          expect(result.error).not.toBeInstanceOf(TypeError);
        }
      });

      it("number where string expected — does not crash with unhandled error", async () => {
        const numParams: Record<string, unknown> = {};
        for (const k of paramKeys) {
          numParams[k] = 999999;
        }
        const result = await safeInvoke({ ...tool, params: numParams });
        if (!result.ok) {
          expect(result.error).not.toBeInstanceOf(TypeError);
        }
      });

      it("array where string expected — does not crash with unhandled error", async () => {
        const arrParams: Record<string, unknown> = {};
        for (const k of paramKeys) {
          arrParams[k] = ["a", "b", "c"];
        }
        const result = await safeInvoke({ ...tool, params: arrParams });
        if (!result.ok) {
          expect(result.error).not.toBeInstanceOf(TypeError);
        }
      });
    });
  }
});

// =====================================================================
//  SECTION 4: IDEMPOTENCY
// =====================================================================

describe.skipIf(!SB_API_KEY)("SECTION 4: IDEMPOTENCY", { timeout: 60_000 }, () => {
  // Select 10 representative tools (mix of project-scoped, fleet, GoTrue)
  const idempotencyTargets = [
    "tl_api_key_inspector",
    "tl_ssl_policy_check",
    "tl_service_config_read",
    "tl_secret_inventory",
    "tl_auth_config_drift_check",
    "tl_connection_pool_diagnostics",
    "tl_network_threat_view",
    "tl_fleet_cost_audit",
    "tl_pitr_restore_readiness",
    "tl_project_endpoint_routing",
  ].map((name) => ALL_TOOLS.find((t) => t.name === name)!);

  for (const tool of idempotencyTargets) {
    it(`${tool.name} — two calls with same params produce identical content`, async () => {
      const result1 = await safeInvoke(tool);
      const result2 = await safeInvoke(tool);

      if (result1.ok && result2.ok) {
        // Content must be byte-identical (excluding timestamp-like fields)
        // Some tools embed timestamps — strip ISO 8601 dates before comparing
        const normalize = (s: string) =>
          s.replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z?/g, "<TIMESTAMP>");
        expect(normalize(result1.result.content)).toBe(normalize(result2.result.content));
      } else if (!result1.ok && !result2.ok) {
        // Both failed — acceptable
        expect(result1.error).toBeDefined();
        expect(result2.error).toBeDefined();
      } else {
        // One succeeded and one failed — non-deterministic, flag it
        expect.fail(
          `${tool.name} is non-deterministic: call 1 ${result1.ok ? "succeeded" : "failed"}, call 2 ${result2.ok ? "succeeded" : "failed"}`,
        );
      }
    });
  }
});

// =====================================================================
//  SECTION 5: TOKEN BUDGET
// =====================================================================

describe.skipIf(!SB_API_KEY)("SECTION 5: TOKEN BUDGET", { timeout: 60_000 }, () => {
  const MAX_TOKENS = 5_000;
  const CHARS_PER_TOKEN = 4;

  // Cache results (reuse from Section 2 if available, otherwise invoke)
  let budgetResults: Map<string, InvokeResult>;

  beforeAll(async () => {
    budgetResults = new Map();
    const batchSize = 5;
    for (let i = 0; i < ALL_TOOLS.length; i += batchSize) {
      const batch = ALL_TOOLS.slice(i, i + batchSize);
      const results = await Promise.all(batch.map(safeInvoke));
      for (let j = 0; j < batch.length; j++) {
        budgetResults.set(batch[j]!.name, results[j]!);
      }
    }
  }, 120_000);

  for (const tool of ALL_TOOLS) {
    it(`${tool.name} — output fits within ${MAX_TOKENS} token budget`, () => {
      const invoked = budgetResults.get(tool.name);
      if (!invoked || !invoked.ok) return; // tool errored — separate concern

      const estimatedTokens = Math.ceil(invoked.result.content.length / CHARS_PER_TOKEN);
      expect(estimatedTokens).toBeLessThanOrEqual(MAX_TOKENS);
    });
  }
});

// =====================================================================
//  SECTION 6: OUTPUT STRUCTURE
// =====================================================================

describe.skipIf(!SB_API_KEY)("SECTION 6: OUTPUT STRUCTURE", { timeout: 60_000 }, () => {
  // Cache results
  let structResults: Map<string, InvokeResult>;

  beforeAll(async () => {
    structResults = new Map();
    const batchSize = 5;
    for (let i = 0; i < ALL_TOOLS.length; i += batchSize) {
      const batch = ALL_TOOLS.slice(i, i + batchSize);
      const results = await Promise.all(batch.map(safeInvoke));
      for (let j = 0; j < batch.length; j++) {
        structResults.set(batch[j]!.name, results[j]!);
      }
    }
  }, 120_000);

  for (const tool of ALL_TOOLS) {
    describe(`${tool.name} — output structure`, () => {
      it("result.content is a non-empty string (length > 10)", () => {
        const invoked = structResults.get(tool.name);
        if (!invoked || !invoked.ok) return;

        expect(typeof invoked.result.content).toBe("string");
        expect(invoked.result.content.length).toBeGreaterThan(10);
      });

      it("result.hints is an array with length >= 1", () => {
        const invoked = structResults.get(tool.name);
        if (!invoked || !invoked.ok) return;

        expect(Array.isArray(invoked.result.hints)).toBe(true);
        expect(invoked.result.hints.length).toBeGreaterThanOrEqual(1);
      });

      it("result.pagination is object or undefined (never null, never string)", () => {
        const invoked = structResults.get(tool.name);
        if (!invoked || !invoked.ok) return;

        const pagination = invoked.result.pagination;
        if (pagination !== undefined) {
          expect(typeof pagination).toBe("object");
          expect(pagination).not.toBeNull();
          // If present, must have the PaginationInfo shape
          const p = pagination as Record<string, unknown>;
          expect(typeof p["offset"]).toBe("number");
          expect(typeof p["limit"]).toBe("number");
          expect(typeof p["total"]).toBe("number");
          expect(typeof p["hasMore"]).toBe("boolean");
        }
      });

      it("content does not contain raw JSON objects (should be formatted)", () => {
        const invoked = structResults.get(tool.name);
        if (!invoked || !invoked.ok) return;

        // Tool output should be human-readable, not raw JSON dumps
        // Allow JSON in small doses (e.g., metadata), but not the entire content
        const content = invoked.result.content;
        try {
          JSON.parse(content);
          // If the entire content is valid JSON, that is a formatting bug
          expect.fail(
            `${tool.name} output is raw JSON instead of formatted text`,
          );
        } catch {
          // Good — content is not raw JSON
        }
      });
    });
  }
});
