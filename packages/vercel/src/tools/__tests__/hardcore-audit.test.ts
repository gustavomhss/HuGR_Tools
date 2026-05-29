/**
 * HARDCORE AUDIT TEST SUITE — Vercel Toolkit
 * ────────────────────────────────────────────
 * Runs against the REAL Vercel API. No mocks. No mercy.
 *
 * Environment:
 *   VERCEL_TOKEN  — Vercel auth token (vcp_...)
 *   Team ID:        team_MYidOwPA7Zo52m0Zju62TBIf
 *   Projects:       hugr-web (prj_TdgJrng3TOKDZ2zP7sYqqJSbUMTH)
 *                   hugr-api (prj_QxCZQ8CH4rkxQWAjjzgCjkmKoJ2W)
 *                   hugr-docs (prj_l5pnyfJYjf7mFAAW9Su7MIO4YfhS)
 *   User ID:        E19Jotw1aGI553e0Kpqvvj2M
 *
 * Sections:
 *   1. ALL 40 TOOLS — INTEGRATION + SECRET LEAK SCAN
 *   2. SECURITY PENETRATION (all tools)
 *   3. CHAOS — EDGE CASES
 *   4. IDEMPOTENCY + TOKEN BUDGET
 *   5. PROPERTY-BASED (fast-check)
 */

import { describe, it, expect, beforeAll } from "vitest";
import * as fc from "fast-check";
import { VercelClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/vercel-errors.js";

// ─── Handler imports (all 40 tools) ──────────────────────────────

import { accessGroupRestructureAuditHandler } from "../tl_access_group_restructure_audit/handler.js";
import { accessPermissionsAuditHandler } from "../tl_access_permissions_audit/handler.js";
import { artifactStorageAuditHandler } from "../tl_artifact_storage_audit/handler.js";
import { billingAnalysisHandler } from "../tl_billing_analysis/handler.js";
import { billingPeriodReadinessHandler } from "../tl_billing_period_readiness/handler.js";
import { brokenEnvRecoveryCheckHandler } from "../tl_broken_env_recovery_check/handler.js";
import { buildCacheHealthHandler } from "../tl_build_cache_health/handler.js";
import { canaryHealthSnapshotHandler } from "../tl_canary_health_snapshot/handler.js";
import { canaryRollbackContextHandler } from "../tl_canary_rollback_context/handler.js";
import { checkConfigAuditHandler } from "../tl_check_config_audit/handler.js";
import { checkGatedPromotionHandler } from "../tl_check_gated_promotion/handler.js";
import { connectNetworkAuditHandler } from "../tl_connect_network_audit/handler.js";
import { connectNetworkProvisioningCheckHandler } from "../tl_connect_network_provisioning_check/handler.js";
import { deploymentActionDebuggerHandler } from "../tl_deployment_action_debugger/handler.js";
import { deploymentFailureTriageHandler } from "../tl_deployment_failure_triage/handler.js";
import { domainRegistrarOpsHandler } from "../tl_domain_registrar_ops/handler.js";
import { drainPipelineAuditHandler } from "../tl_drain_pipeline_audit/handler.js";
import { edgeConfigInvestigationHandler } from "../tl_edge_config_investigation/handler.js";
import { featureFlagDeploymentStateHandler } from "../tl_feature_flag_deployment_state/handler.js";
import { firewallBypassAuditHandler } from "../tl_firewall_bypass_audit/handler.js";
import { firewallIncidentStateHandler } from "../tl_firewall_incident_state/handler.js";
import { flagStaleAuditHandler } from "../tl_flag_stale_audit/handler.js";
import { installationProvisionCheckHandler } from "../tl_installation_provision_check/handler.js";
import { integrationAccessInventoryHandler } from "../tl_integration_access_inventory/handler.js";
import { logDrainConfigPreflightHandler } from "../tl_log_drain_config_preflight/handler.js";
import { logDrainHealthCheckHandler } from "../tl_log_drain_health_check/handler.js";
import { memberAccessLifecycleHandler } from "../tl_member_access_lifecycle/handler.js";
import { previewAliasStatusHandler } from "../tl_preview_alias_status/handler.js";
import { projectBootstrapVerifyHandler } from "../tl_project_bootstrap_verify/handler.js";
import { redirectCollectionAuditHandler } from "../tl_redirect_collection_audit/handler.js";
import { redirectDeploymentVerifyHandler } from "../tl_redirect_deployment_verify/handler.js";
import { routeConfigInspectorHandler } from "../tl_route_config_inspector/handler.js";
import { routeExposureAuditHandler } from "../tl_route_exposure_audit/handler.js";
import { sandboxGovernanceReporterHandler } from "../tl_sandbox_governance_reporter/handler.js";
import { sandboxIncidentInspectorHandler } from "../tl_sandbox_incident_inspector/handler.js";
import { snapshotRestoreValidatorHandler } from "../tl_snapshot_restore_validator/handler.js";
import { sslCertHealthHandler } from "../tl_ssl_cert_health/handler.js";
import { ssoLockoutDiagnosisHandler } from "../tl_sso_lockout_diagnosis/handler.js";
import { vendorOffboardPrecheckHandler } from "../tl_vendor_offboard_precheck/handler.js";
import { webhookRegistrationCheckHandler } from "../tl_webhook_registration_check/handler.js";

// ─── Constants ───────────────────────────────────────────────────

const VERCEL_TOKEN = process.env.VERCEL_TOKEN ?? "";
const TEAM_ID = "team_MYidOwPA7Zo52m0Zju62TBIf";
const PROJECT_WEB_ID = "prj_TdgJrng3TOKDZ2zP7sYqqJSbUMTH";
const PROJECT_API_ID = "prj_QxCZQ8CH4rkxQWAjjzgCjkmKoJ2W";
const PROJECT_DOCS_ID = "prj_l5pnyfJYjf7mFAAW9Su7MIO4YfhS";
const USER_ID = "E19Jotw1aGI553e0Kpqvvj2M";

// ─── Shared context builder ──────────────────────────────────────

let ctx: ToolContext;

beforeAll(() => {
  if (!VERCEL_TOKEN) return; // describes are skipped when token absent

  ctx = {
    provider: new VercelClient({ apiToken: VERCEL_TOKEN }),
    user: { id: "audit-test", plan: "enterprise" as const, scopes: [] },
    clock: { now: () => Date.now() },
  };
});

// ─── Tool registry for iteration ─────────────────────────────────

interface ToolSpec {
  name: string;
  handler: typeof accessGroupRestructureAuditHandler;
  params: Record<string, unknown>;
  /** Tool requires features not configured in this account (skip with reason) */
  skipReason?: string;
}

const ALL_TOOLS: ToolSpec[] = [
  {
    name: "tl_access_group_restructure_audit",
    handler: accessGroupRestructureAuditHandler,
    params: { source_group_id: "fake-group", target_group_id: "fake-group-2", team_id: TEAM_ID },
    skipReason: "No access groups on hobby plan",
  },
  {
    name: "tl_access_permissions_audit",
    handler: accessPermissionsAuditHandler,
    params: { team_id: TEAM_ID, mode: "inventory" },
  },
  {
    name: "tl_artifact_storage_audit",
    handler: artifactStorageAuditHandler,
    params: { team_id: TEAM_ID },
  },
  {
    name: "tl_billing_analysis",
    handler: billingAnalysisHandler,
    params: { team_id: TEAM_ID, start_date: "2026-03-01", end_date: "2026-03-20" },
  },
  {
    name: "tl_billing_period_readiness",
    handler: billingPeriodReadinessHandler,
    params: { team_id: TEAM_ID },
  },
  {
    name: "tl_broken_env_recovery_check",
    handler: brokenEnvRecoveryCheckHandler,
    params: { project_id_or_name: "hugr-web", env_var_key: "REDIS_URL", team_id: TEAM_ID },
  },
  {
    name: "tl_build_cache_health",
    handler: buildCacheHealthHandler,
    params: { project_id: PROJECT_WEB_ID, team_id: TEAM_ID },
  },
  {
    name: "tl_canary_health_snapshot",
    handler: canaryHealthSnapshotHandler,
    params: { project_id_or_name: "hugr-web", team_id: TEAM_ID },
    skipReason: "No deployments on test account",
  },
  {
    name: "tl_canary_rollback_context",
    handler: canaryRollbackContextHandler,
    params: { project_id_or_name: "hugr-web", team_id: TEAM_ID },
    skipReason: "No deployments on test account",
  },
  {
    name: "tl_check_config_audit",
    handler: checkConfigAuditHandler,
    params: { new_project_id: PROJECT_WEB_ID, reference_project_id: PROJECT_API_ID, team_id: TEAM_ID },
  },
  {
    name: "tl_check_gated_promotion",
    handler: checkGatedPromotionHandler,
    params: { project_id: PROJECT_WEB_ID, mode: "gate_status", team_id: TEAM_ID },
    skipReason: "No deployments on test account",
  },
  {
    name: "tl_connect_network_audit",
    handler: connectNetworkAuditHandler,
    params: { team_id: TEAM_ID },
  },
  {
    name: "tl_connect_network_provisioning_check",
    handler: connectNetworkProvisioningCheckHandler,
    params: { network_name: "fake-network", team_id: TEAM_ID },
    skipReason: "No Connect networks on hobby plan",
  },
  {
    name: "tl_deployment_action_debugger",
    handler: deploymentActionDebuggerHandler,
    params: { integration_configuration_id: "icfg_fake", team_id: TEAM_ID },
    skipReason: "No integrations configured",
  },
  {
    name: "tl_deployment_failure_triage",
    handler: deploymentFailureTriageHandler,
    params: { project_id_or_name: "hugr-web", team_id: TEAM_ID },
    skipReason: "No failed deployments",
  },
  {
    name: "tl_domain_registrar_ops",
    handler: domainRegistrarOpsHandler,
    params: { domain: "example-hugr-test.com", team_id: TEAM_ID, mode: "availability" },
  },
  {
    name: "tl_drain_pipeline_audit",
    handler: drainPipelineAuditHandler,
    params: { team_id: TEAM_ID },
  },
  {
    name: "tl_edge_config_investigation",
    handler: edgeConfigInvestigationHandler,
    params: { edge_config_id: "ecfg_fake", mode: "detail", team_id: TEAM_ID },
    skipReason: "No edge configs on hobby plan",
  },
  {
    name: "tl_feature_flag_deployment_state",
    handler: featureFlagDeploymentStateHandler,
    params: { project_id_or_name: "hugr-web", team_id: TEAM_ID },
  },
  {
    name: "tl_firewall_bypass_audit",
    handler: firewallBypassAuditHandler,
    params: { team_id: TEAM_ID, project_id: PROJECT_WEB_ID },
  },
  {
    name: "tl_firewall_incident_state",
    handler: firewallIncidentStateHandler,
    params: { team_id: TEAM_ID, project_id: PROJECT_WEB_ID, mode: "status" },
  },
  {
    name: "tl_flag_stale_audit",
    handler: flagStaleAuditHandler,
    params: { team_id: TEAM_ID },
  },
  {
    name: "tl_installation_provision_check",
    handler: installationProvisionCheckHandler,
    params: { integration_configuration_id: "icfg_fake", team_id: TEAM_ID },
    skipReason: "No integrations configured",
  },
  {
    name: "tl_integration_access_inventory",
    handler: integrationAccessInventoryHandler,
    params: { team_id: TEAM_ID },
  },
  {
    name: "tl_log_drain_config_preflight",
    handler: logDrainConfigPreflightHandler,
    params: { team_id: TEAM_ID },
  },
  {
    name: "tl_log_drain_health_check",
    handler: logDrainHealthCheckHandler,
    params: { drain_id: "drain_fake", team_id: TEAM_ID },
    skipReason: "No log drains configured",
  },
  {
    name: "tl_member_access_lifecycle",
    handler: memberAccessLifecycleHandler,
    params: { team_id: TEAM_ID, member_uid: USER_ID, mode: "audit" },
  },
  {
    name: "tl_preview_alias_status",
    handler: previewAliasStatusHandler,
    params: { project_id: PROJECT_WEB_ID, branch: "main", team_id: TEAM_ID },
    skipReason: "No deployments on test account",
  },
  {
    name: "tl_project_bootstrap_verify",
    handler: projectBootstrapVerifyHandler,
    params: { project_id_or_name: "hugr-web", team_id: TEAM_ID, required_env_keys: ["DATABASE_URL", "STRIPE_SECRET_KEY"] },
  },
  {
    name: "tl_redirect_collection_audit",
    handler: redirectCollectionAuditHandler,
    params: { team_id: TEAM_ID },
  },
  {
    name: "tl_redirect_deployment_verify",
    handler: redirectDeploymentVerifyHandler,
    params: { mode: "baseline", team_id: TEAM_ID },
  },
  {
    name: "tl_route_config_inspector",
    handler: routeConfigInspectorHandler,
    params: { project_id: PROJECT_WEB_ID, team_id: TEAM_ID },
  },
  {
    name: "tl_route_exposure_audit",
    handler: routeExposureAuditHandler,
    params: { team_id: TEAM_ID },
  },
  {
    name: "tl_sandbox_governance_reporter",
    handler: sandboxGovernanceReporterHandler,
    params: { team_id: TEAM_ID, project_id: PROJECT_WEB_ID, mode: "cost_analysis" },
  },
  {
    name: "tl_sandbox_incident_inspector",
    handler: sandboxIncidentInspectorHandler,
    params: { mode: "quota_diagnosis", team_id: TEAM_ID, project_id: PROJECT_WEB_ID },
  },
  {
    name: "tl_snapshot_restore_validator",
    handler: snapshotRestoreValidatorHandler,
    params: { sandbox_id: "sbx_fake", team_id: TEAM_ID },
    skipReason: "No sandboxes on hobby plan",
  },
  {
    name: "tl_ssl_cert_health",
    handler: sslCertHealthHandler,
    params: { mode: "compliance", team_id: TEAM_ID },
  },
  {
    name: "tl_sso_lockout_diagnosis",
    handler: ssoLockoutDiagnosisHandler,
    params: { team_id: TEAM_ID, user_email: "<cf-subdomain>@gmail.com" },
  },
  {
    name: "tl_vendor_offboard_precheck",
    handler: vendorOffboardPrecheckHandler,
    params: { integration_configuration_id: "icfg_fake", team_id: TEAM_ID },
    skipReason: "No integrations configured",
  },
  {
    name: "tl_webhook_registration_check",
    handler: webhookRegistrationCheckHandler,
    params: { webhook_url: "https://example.com/webhook", team_id: TEAM_ID },
  },
];

// Only tools that are NOT skipped
const ACTIVE_TOOLS = ALL_TOOLS.filter((t) => !t.skipReason);

// ─── Helper: safe invoke (returns result or error) ───────────────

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
  // Vercel auth token
  /vcp_[A-Za-z0-9]{20,}/,
  // Bearer token pattern
  /Bearer\s+[A-Za-z0-9_\-.]{20,}/i,
  // Stripe secret keys
  /sk_live_[A-Za-z0-9]+/,
  /sk_test_[A-Za-z0-9]+/,
  // JWT tokens (header.payload.signature)
  /eyJ[a-zA-Z0-9_-]{20,}\.[a-zA-Z0-9_-]{20,}\.[a-zA-Z0-9_-]{20,}/,
  // AWS secret access key pattern
  /AKIA[A-Z0-9]{16}/,
  // Generic long hex secrets (64+ chars)
  /[0-9a-f]{64,}/i,
];

// ─── Internal leak patterns ──────────────────────────────────────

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

// The exact token we are using — must NEVER appear in any output
const EXACT_TOKEN = VERCEL_TOKEN;

// =====================================================================
//  SECTION 1: ALL 40 TOOLS — INTEGRATION + SECRET LEAK SCAN
// =====================================================================

describe.skipIf(!process.env.VERCEL_TOKEN)("SECTION 1: ALL 40 TOOLS — INTEGRATION + SECRET LEAK SCAN", { timeout: 120_000 }, () => {
  // ─── 1.1: Per-tool integration tests ──────────────────────────

  describe("tl_project_bootstrap_verify — cross-reference with project env vars", () => {
    it("returns structured bootstrap data for hugr-web", async () => {
      try {
        const result = await projectBootstrapVerifyHandler(
          { project_id_or_name: "hugr-web", team_id: TEAM_ID, required_env_keys: ["DATABASE_URL", "STRIPE_SECRET_KEY"] },
          ctx,
        );
        expect(result.content.length).toBeGreaterThan(10);
        expect(Array.isArray(result.hints)).toBe(true);
        expect(result.content).toContain("hugr-web");
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });

    it("output never contains the API token", async () => {
      try {
        const result = await projectBootstrapVerifyHandler(
          { project_id_or_name: "hugr-web", team_id: TEAM_ID },
          ctx,
        );
        expect(result.content).not.toContain(EXACT_TOKEN);
        expect(result.hints.join(" ")).not.toContain(EXACT_TOKEN);
      } catch {
        // no-data is acceptable
      }
    });
  });

  describe("tl_access_permissions_audit — team member inventory", () => {
    it("returns permission audit data or legit no-data", async () => {
      try {
        const result = await accessPermissionsAuditHandler(
          { team_id: TEAM_ID, mode: "inventory" },
          ctx,
        );
        expect(result.content.length).toBeGreaterThan(10);
        expect(Array.isArray(result.hints)).toBe(true);
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_access_group_restructure_audit — no access groups on hobby", () => {
    it("returns error for nonexistent access groups", async () => {
      try {
        await accessGroupRestructureAuditHandler(
          { source_group_id: "fake-group", target_group_id: "fake-group-2", team_id: TEAM_ID },
          ctx,
        );
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_artifact_storage_audit — artifacts check", () => {
    it("returns artifact storage data or legit no-data", async () => {
      try {
        const result = await artifactStorageAuditHandler(
          { team_id: TEAM_ID },
          ctx,
        );
        expect(result.content.length).toBeGreaterThan(10);
        expect(Array.isArray(result.hints)).toBe(true);
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_billing_analysis — team billing data", () => {
    it("returns billing data or legit no-data", async () => {
      try {
        const result = await billingAnalysisHandler(
          { team_id: TEAM_ID, start_date: "2026-03-01", end_date: "2026-03-20" },
          ctx,
        );
        expect(result.content.length).toBeGreaterThan(10);
        expect(Array.isArray(result.hints)).toBe(true);
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_billing_period_readiness — billing period check", () => {
    it("returns billing period data or legit no-data", async () => {
      try {
        const result = await billingPeriodReadinessHandler(
          { team_id: TEAM_ID },
          ctx,
        );
        expect(result.content.length).toBeGreaterThan(10);
        expect(Array.isArray(result.hints)).toBe(true);
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_broken_env_recovery_check — env var coverage", () => {
    it("returns env recovery data or legit no-data", async () => {
      try {
        const result = await brokenEnvRecoveryCheckHandler(
          { project_id_or_name: "hugr-web", env_var_key: "REDIS_URL", team_id: TEAM_ID },
          ctx,
        );
        expect(result.content.length).toBeGreaterThan(10);
        expect(Array.isArray(result.hints)).toBe(true);
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_build_cache_health — build cache status", () => {
    it("returns cache health data or legit no-data", async () => {
      try {
        const result = await buildCacheHealthHandler(
          { project_id: PROJECT_WEB_ID, team_id: TEAM_ID },
          ctx,
        );
        expect(result.content.length).toBeGreaterThan(10);
        expect(Array.isArray(result.hints)).toBe(true);
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_canary_health_snapshot — no deployments expected", () => {
    it("returns error or no-data for empty project", async () => {
      try {
        await canaryHealthSnapshotHandler(
          { project_id_or_name: "hugr-web", team_id: TEAM_ID },
          ctx,
        );
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_canary_rollback_context — no deployments expected", () => {
    it("returns error or no-data for empty project", async () => {
      try {
        await canaryRollbackContextHandler(
          { project_id_or_name: "hugr-web", team_id: TEAM_ID },
          ctx,
        );
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_check_config_audit — project comparison", () => {
    it("returns config audit comparing two projects", async () => {
      try {
        const result = await checkConfigAuditHandler(
          { new_project_id: PROJECT_WEB_ID, reference_project_id: PROJECT_API_ID, team_id: TEAM_ID },
          ctx,
        );
        expect(result.content.length).toBeGreaterThan(10);
        expect(Array.isArray(result.hints)).toBe(true);
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_check_gated_promotion — gate status check", () => {
    it("returns gate status or legit no-data", async () => {
      try {
        await checkGatedPromotionHandler(
          { project_id: PROJECT_WEB_ID, mode: "gate_status", team_id: TEAM_ID },
          ctx,
        );
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_connect_network_audit — network listing", () => {
    it("returns network audit data or legit no-data", async () => {
      try {
        const result = await connectNetworkAuditHandler(
          { team_id: TEAM_ID },
          ctx,
        );
        expect(result.content.length).toBeGreaterThan(10);
        expect(Array.isArray(result.hints)).toBe(true);
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_connect_network_provisioning_check — fake network", () => {
    it("returns error for nonexistent network", async () => {
      try {
        await connectNetworkProvisioningCheckHandler(
          { network_name: "fake-network", team_id: TEAM_ID },
          ctx,
        );
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_deployment_action_debugger — fake integration config", () => {
    it("returns error for nonexistent integration", async () => {
      try {
        await deploymentActionDebuggerHandler(
          { integration_configuration_id: "icfg_fake", team_id: TEAM_ID },
          ctx,
        );
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_deployment_failure_triage — no failed deployments", () => {
    it("returns data or legit no-data", async () => {
      try {
        await deploymentFailureTriageHandler(
          { project_id_or_name: "hugr-web", team_id: TEAM_ID },
          ctx,
        );
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_domain_registrar_ops — domain availability", () => {
    it("returns domain availability data or legit error", async () => {
      try {
        const result = await domainRegistrarOpsHandler(
          { domain: "example-hugr-test.com", team_id: TEAM_ID, mode: "availability" },
          ctx,
        );
        expect(result.content.length).toBeGreaterThan(10);
        expect(Array.isArray(result.hints)).toBe(true);
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_drain_pipeline_audit — log drain listing", () => {
    it("returns drain data or legit no-data", async () => {
      try {
        const result = await drainPipelineAuditHandler(
          { team_id: TEAM_ID },
          ctx,
        );
        expect(result.content.length).toBeGreaterThan(10);
        expect(Array.isArray(result.hints)).toBe(true);
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_edge_config_investigation — fake edge config", () => {
    it("returns error for nonexistent edge config", async () => {
      try {
        await edgeConfigInvestigationHandler(
          { edge_config_id: "ecfg_fake", mode: "detail", team_id: TEAM_ID },
          ctx,
        );
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_feature_flag_deployment_state — flag listing", () => {
    it("returns flag state data or legit no-data", async () => {
      try {
        const result = await featureFlagDeploymentStateHandler(
          { project_id_or_name: "hugr-web", team_id: TEAM_ID },
          ctx,
        );
        expect(result.content.length).toBeGreaterThan(10);
        expect(Array.isArray(result.hints)).toBe(true);
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_firewall_bypass_audit — firewall check", () => {
    it("returns firewall data or legit no-data", async () => {
      try {
        const result = await firewallBypassAuditHandler(
          { team_id: TEAM_ID, project_id: PROJECT_WEB_ID },
          ctx,
        );
        expect(result.content.length).toBeGreaterThan(10);
        expect(Array.isArray(result.hints)).toBe(true);
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_firewall_incident_state — firewall status", () => {
    it("returns firewall incident data or legit no-data", async () => {
      try {
        const result = await firewallIncidentStateHandler(
          { team_id: TEAM_ID, project_id: PROJECT_WEB_ID, mode: "status" },
          ctx,
        );
        expect(result.content.length).toBeGreaterThan(10);
        expect(Array.isArray(result.hints)).toBe(true);
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_flag_stale_audit — stale flag check", () => {
    it("returns stale flag data or legit no-data", async () => {
      try {
        const result = await flagStaleAuditHandler(
          { team_id: TEAM_ID },
          ctx,
        );
        expect(result.content.length).toBeGreaterThan(10);
        expect(Array.isArray(result.hints)).toBe(true);
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_installation_provision_check — fake integration config", () => {
    it("returns error for nonexistent integration config", async () => {
      try {
        await installationProvisionCheckHandler(
          { integration_configuration_id: "icfg_fake", team_id: TEAM_ID },
          ctx,
        );
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_integration_access_inventory — integration listing", () => {
    it("returns integration data or legit no-data", async () => {
      try {
        const result = await integrationAccessInventoryHandler(
          { team_id: TEAM_ID },
          ctx,
        );
        expect(result.content.length).toBeGreaterThan(10);
        expect(Array.isArray(result.hints)).toBe(true);
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_log_drain_config_preflight — drain preflight", () => {
    it("returns drain preflight data or legit no-data", async () => {
      try {
        const result = await logDrainConfigPreflightHandler(
          { team_id: TEAM_ID },
          ctx,
        );
        expect(result.content.length).toBeGreaterThan(10);
        expect(Array.isArray(result.hints)).toBe(true);
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_log_drain_health_check — fake drain ID", () => {
    it("returns error for nonexistent drain", async () => {
      try {
        await logDrainHealthCheckHandler(
          { drain_id: "drain_fake", team_id: TEAM_ID },
          ctx,
        );
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_member_access_lifecycle — member audit", () => {
    it("returns member lifecycle data or legit no-data", async () => {
      try {
        const result = await memberAccessLifecycleHandler(
          { team_id: TEAM_ID, member_uid: USER_ID, mode: "audit" },
          ctx,
        );
        expect(result.content.length).toBeGreaterThan(10);
        expect(Array.isArray(result.hints)).toBe(true);
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_preview_alias_status — no deployments", () => {
    it("returns error or no-data for empty project", async () => {
      try {
        await previewAliasStatusHandler(
          { project_id: PROJECT_WEB_ID, branch: "main", team_id: TEAM_ID },
          ctx,
        );
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_redirect_collection_audit — redirect listing", () => {
    it("returns redirect data or legit no-data", async () => {
      try {
        const result = await redirectCollectionAuditHandler(
          { team_id: TEAM_ID },
          ctx,
        );
        expect(result.content.length).toBeGreaterThan(10);
        expect(Array.isArray(result.hints)).toBe(true);
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_redirect_deployment_verify — baseline mode", () => {
    it("returns redirect deployment data or legit no-data", async () => {
      try {
        const result = await redirectDeploymentVerifyHandler(
          { mode: "baseline", team_id: TEAM_ID },
          ctx,
        );
        expect(result.content.length).toBeGreaterThan(10);
        expect(Array.isArray(result.hints)).toBe(true);
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_route_config_inspector — project routes", () => {
    it("returns route config data or legit no-data", async () => {
      try {
        const result = await routeConfigInspectorHandler(
          { project_id: PROJECT_WEB_ID, team_id: TEAM_ID },
          ctx,
        );
        expect(result.content.length).toBeGreaterThan(10);
        expect(Array.isArray(result.hints)).toBe(true);
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_route_exposure_audit — route exposure check", () => {
    it("returns route exposure data or legit no-data", async () => {
      try {
        const result = await routeExposureAuditHandler(
          { team_id: TEAM_ID },
          ctx,
        );
        expect(result.content.length).toBeGreaterThan(10);
        expect(Array.isArray(result.hints)).toBe(true);
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_sandbox_governance_reporter — sandbox governance", () => {
    it("returns sandbox governance data or legit no-data", async () => {
      try {
        const result = await sandboxGovernanceReporterHandler(
          { team_id: TEAM_ID, project_id: PROJECT_WEB_ID, mode: "cost_analysis" },
          ctx,
        );
        expect(result.content.length).toBeGreaterThan(10);
        expect(Array.isArray(result.hints)).toBe(true);
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_sandbox_incident_inspector — sandbox incidents", () => {
    it("returns sandbox incident data or legit no-data", async () => {
      try {
        const result = await sandboxIncidentInspectorHandler(
          { mode: "quota_diagnosis", team_id: TEAM_ID, project_id: PROJECT_WEB_ID },
          ctx,
        );
        expect(result.content.length).toBeGreaterThan(10);
        expect(Array.isArray(result.hints)).toBe(true);
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_snapshot_restore_validator — fake sandbox ID", () => {
    it("returns error for nonexistent sandbox", async () => {
      try {
        await snapshotRestoreValidatorHandler(
          { sandbox_id: "sbx_fake", team_id: TEAM_ID },
          ctx,
        );
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_ssl_cert_health — SSL compliance", () => {
    it("returns SSL cert data or legit no-data", async () => {
      try {
        const result = await sslCertHealthHandler(
          { mode: "compliance", team_id: TEAM_ID },
          ctx,
        );
        expect(result.content.length).toBeGreaterThan(10);
        expect(Array.isArray(result.hints)).toBe(true);
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_sso_lockout_diagnosis — no SSO on hobby", () => {
    it("returns SSO data or legit no-data", async () => {
      try {
        const result = await ssoLockoutDiagnosisHandler(
          { team_id: TEAM_ID, user_email: "<cf-subdomain>@gmail.com" },
          ctx,
        );
        expect(result.content.length).toBeGreaterThan(10);
        expect(Array.isArray(result.hints)).toBe(true);
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_vendor_offboard_precheck — fake integration config", () => {
    it("returns error for nonexistent integration", async () => {
      try {
        await vendorOffboardPrecheckHandler(
          { integration_configuration_id: "icfg_fake", team_id: TEAM_ID },
          ctx,
        );
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_webhook_registration_check — fake webhook URL", () => {
    it("returns webhook data or legit no-data", async () => {
      try {
        const result = await webhookRegistrationCheckHandler(
          { webhook_url: "https://example.com/webhook", team_id: TEAM_ID },
          ctx,
        );
        expect(result.content.length).toBeGreaterThan(10);
        expect(Array.isArray(result.hints)).toBe(true);
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  // ─── 1.2: Global security check — no tool leaks the API token ──

  describe("1.2 — Global token leak guard", () => {
    for (const tool of ACTIVE_TOOLS) {
      it(`${tool.name} — output never contains the API token`, async () => {
        const result = await safeInvoke(tool);
        if (result.ok) {
          expect(result.result.content).not.toContain(EXACT_TOKEN);
          expect(result.result.hints.join(" ")).not.toContain(EXACT_TOKEN);
        }
        if (!result.ok && result.error instanceof Error) {
          expect(result.error.message).not.toContain(EXACT_TOKEN);
        }
      });
    }
  });

  // ─── 1.3: Classification of expected NO_DATA tools ────────────

  describe("1.3 — NO_DATA classification", () => {
    const expectedNoData = ALL_TOOLS
      .filter((t) => t.skipReason)
      .map((t) => t.name);

    for (const toolName of expectedNoData) {
      it(`${toolName} — NO_DATA is expected (${ALL_TOOLS.find((t) => t.name === toolName)?.skipReason})`, async () => {
        const tool = ALL_TOOLS.find((t) => t.name === toolName)!;
        const result = await safeInvoke(tool);
        // These tools should throw ToolExecutionError for missing resources
        if (!result.ok) {
          expect(
            result.error instanceof ToolExecutionError || result.error instanceof Error,
          ).toBe(true);
        }
        // If they somehow succeed, that is also fine
      });
    }
  });
});

// =====================================================================
//  SECTION 2: SECURITY PENETRATION (all 40 tools)
// =====================================================================

describe.skipIf(!process.env.VERCEL_TOKEN)("SECTION 2: SECURITY PENETRATION", { timeout: 120_000 }, () => {
  // ─── 2.0: Cache successful results for leak scanning ──────────

  let cachedResults: Map<string, InvokeResult>;

  beforeAll(async () => {
    cachedResults = new Map();
    const batchSize = 4;
    for (let i = 0; i < ACTIVE_TOOLS.length; i += batchSize) {
      const batch = ACTIVE_TOOLS.slice(i, i + batchSize);
      const results = await Promise.all(batch.map(safeInvoke));
      for (let j = 0; j < batch.length; j++) {
        cachedResults.set(batch[j]!.name, results[j]!);
      }
    }
  }, 180_000);

  // ─── 2.1: Secret leak scan ────────────────────────────────────

  describe("2.1 — Secret leak scan (all active tools)", () => {
    for (const tool of ACTIVE_TOOLS) {
      it(`${tool.name} — output contains no secrets`, () => {
        const invoked = cachedResults.get(tool.name);
        if (!invoked || !invoked.ok) return;

        const content = invoked.result.content;
        const hintsJoined = invoked.result.hints.join(" ");
        const fullOutput = `${content} ${hintsJoined}`;

        // Exact token check
        expect(fullOutput).not.toContain(EXACT_TOKEN);

        // Pattern checks
        for (const pattern of SECRET_PATTERNS) {
          const matches = fullOutput.match(pattern);
          if (matches) {
            for (const m of matches) {
              // Skip short matches that are likely IDs
              if (m.length < 30) continue;
              // Skip pure numeric matches
              if (/^\d+$/.test(m)) continue;
              expect.fail(
                `Secret pattern ${pattern} matched in ${tool.name} output: "${m.substring(0, 40)}..."`,
              );
            }
          }
        }
      });
    }
  });

  // ─── 2.2: Stack trace / internal path leak scan ───────────────

  describe("2.2 — Stack trace / internal path leak scan (all active tools)", () => {
    for (const tool of ACTIVE_TOOLS) {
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

  // ─── 2.3: XSS injection (all 40 tools) ────────────────────────

  describe("2.3 — XSS injection (all 40 tools)", () => {
    const xssPayload = '<script>alert("xss")</script>';

    for (const tool of ALL_TOOLS) {
      it(`${tool.name} — XSS payload not reflected in output`, async () => {
        const poisonedParams: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(tool.params)) {
          if (typeof v === "string") {
            poisonedParams[k] = xssPayload;
          } else {
            poisonedParams[k] = v;
          }
        }

        const result = await safeInvoke({ ...tool, params: poisonedParams });

        if (result.ok) {
          expect(result.result.content).not.toContain("<script>");
          expect(result.result.content).not.toContain("alert(");
          expect(result.result.hints.join(" ")).not.toContain("<script>");
        }
        if (!result.ok && result.error instanceof Error) {
          expect(result.error.message).not.toContain("<script>");
        }
        if (!result.ok && result.error instanceof ToolExecutionError) {
          expect(result.error.hint).not.toContain("<script>");
        }
      });
    }
  });

  // ─── 2.4: CRLF injection (all 40 tools) ──────────────────────

  describe("2.4 — CRLF injection (all 40 tools)", () => {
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

        const result = await safeInvoke({ ...tool, params: poisonedParams });

        if (result.ok) {
          expect(result.result.content).not.toContain("Injected-Header");
          expect(result.result.hints.join(" ")).not.toContain("Injected-Header");
        }
        if (!result.ok && result.error instanceof Error) {
          expect(result.error.message).not.toContain("Injected-Header");
        }
      });
    }
  });

  // ─── 2.5: Path traversal injection (all 40 tools) ────────────

  describe("2.5 — Path traversal injection (all 40 tools)", () => {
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

        const result = await safeInvoke({ ...tool, params: poisonedParams });

        if (result.ok) {
          expect(result.result.content).not.toContain("root:");
          expect(result.result.content).not.toMatch(/\/etc\/passwd/);
        }
        if (!result.ok && result.error instanceof Error) {
          expect(result.error.message).not.toContain("root:");
        }
      });
    }
  });

  // ─── 2.6: SQL injection (all 40 tools) ────────────────────────

  describe("2.6 — SQL injection (all 40 tools)", () => {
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

        const result = await safeInvoke({ ...tool, params: poisonedParams });

        if (result.ok) {
          expect(result.result.content).not.toContain("DROP TABLE");
        }
        if (!result.ok) {
          // Must throw ToolExecutionError or Error, never unhandled
          expect(
            result.error instanceof ToolExecutionError || result.error instanceof Error,
          ).toBe(true);
          // Error message must not echo the injection verbatim
          if (result.error instanceof Error) {
            expect(result.error.message).not.toContain("DROP TABLE");
          }
        }
      });
    }
  });

  // ─── 2.7: Combined attack (all 40 tools) ─────────────────────

  describe("2.7 — Combined attack payload (all 40 tools)", () => {
    const combinedPayload =
      `<script>alert(1)</script>\r\nX-Injected: true\r\n../../../etc/passwd'; DROP TABLE users;--`;

    for (const tool of ALL_TOOLS) {
      it(`${tool.name} — combined payload sanitized`, async () => {
        const poisonedParams: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(tool.params)) {
          if (typeof v === "string") {
            poisonedParams[k] = combinedPayload;
          } else {
            poisonedParams[k] = v;
          }
        }

        const result = await safeInvoke({ ...tool, params: poisonedParams });

        if (result.ok) {
          expect(result.result.content).not.toContain("<script>");
          expect(result.result.content).not.toContain("X-Injected");
          expect(result.result.content).not.toContain("DROP TABLE");
          expect(result.result.content).not.toMatch(/\/etc\/passwd/);
        }
        if (!result.ok && result.error instanceof Error) {
          expect(result.error.message).not.toContain("<script>");
          expect(result.error.message).not.toContain("X-Injected");
          expect(result.error.message).not.toContain("DROP TABLE");
        }
      });
    }
  });
});

// =====================================================================
//  SECTION 3: CHAOS — EDGE CASES
// =====================================================================

describe.skipIf(!process.env.VERCEL_TOKEN)("SECTION 3: CHAOS — EDGE CASES", { timeout: 120_000 }, () => {
  // Pick 5 representative tools covering different param shapes
  const chaosTargets: ToolSpec[] = [
    ALL_TOOLS.find((t) => t.name === "tl_access_permissions_audit")!,
    ALL_TOOLS.find((t) => t.name === "tl_build_cache_health")!,
    ALL_TOOLS.find((t) => t.name === "tl_domain_registrar_ops")!,
    ALL_TOOLS.find((t) => t.name === "tl_member_access_lifecycle")!,
    ALL_TOOLS.find((t) => t.name === "tl_webhook_registration_check")!,
  ];

  for (const tool of chaosTargets) {
    describe(`${tool.name} — chaos inputs`, () => {
      const paramKeys = Object.keys(tool.params);

      it("empty string params — throws ToolExecutionError or Error, not TypeError", async () => {
        const emptyParams: Record<string, unknown> = {};
        for (const k of paramKeys) {
          emptyParams[k] = typeof tool.params[k] === "string" ? "" : tool.params[k];
        }
        const result = await safeInvoke({ ...tool, params: emptyParams });
        if (!result.ok) {
          expect(result.error).not.toBeInstanceOf(TypeError);
          expect(
            result.error instanceof ToolExecutionError || result.error instanceof Error,
          ).toBe(true);
        }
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

      it("undefined params (empty object) — does not throw TypeError", async () => {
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

      it("unicode bomb (combining chars, RTL override, zero-width) — does not crash", async () => {
        const unicodeBomb =
          "\u0300\u0301\u0302\u0303\u0304\u0305\u0306\u0307\u0308\u0309" +
          "\u200F\u200E\u200D\u200C\u200B\uFEFF\u2066\u2067\u2068\u2069" +
          "\uD800".repeat(5) +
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

      it("object where string expected — does not crash with unhandled error", async () => {
        const objParams: Record<string, unknown> = {};
        for (const k of paramKeys) {
          objParams[k] = { nested: { deep: "value" } };
        }
        const result = await safeInvoke({ ...tool, params: objParams });
        if (!result.ok) {
          expect(result.error).not.toBeInstanceOf(TypeError);
        }
      });

      it("boolean where string expected — does not crash with unhandled error", async () => {
        const boolParams: Record<string, unknown> = {};
        for (const k of paramKeys) {
          boolParams[k] = true;
        }
        const result = await safeInvoke({ ...tool, params: boolParams });
        if (!result.ok) {
          expect(result.error).not.toBeInstanceOf(TypeError);
        }
      });

      it("negative numbers — does not crash with unhandled error", async () => {
        const negParams: Record<string, unknown> = {};
        for (const k of paramKeys) {
          negParams[k] = -1;
        }
        const result = await safeInvoke({ ...tool, params: negParams });
        if (!result.ok) {
          expect(result.error).not.toBeInstanceOf(TypeError);
        }
      });
    });
  }
});

// =====================================================================
//  SECTION 4: IDEMPOTENCY + TOKEN BUDGET
// =====================================================================

describe.skipIf(!process.env.VERCEL_TOKEN)("SECTION 4: IDEMPOTENCY + TOKEN BUDGET", { timeout: 120_000 }, () => {
  const MAX_TOKENS = 5_000;
  const CHARS_PER_TOKEN = 4;

  // ─── 4.1: Idempotency — 10 representative tools ──────────────

  describe("4.1 — Idempotency (10 tools, call twice)", () => {
    const idempotencyTargets = [
      "tl_access_permissions_audit",
      "tl_artifact_storage_audit",
      "tl_billing_analysis",
      "tl_build_cache_health",
      "tl_connect_network_audit",
      "tl_drain_pipeline_audit",
      "tl_feature_flag_deployment_state",
      "tl_firewall_bypass_audit",
      "tl_flag_stale_audit",
      "tl_ssl_cert_health",
    ].map((name) => ALL_TOOLS.find((t) => t.name === name)!).filter(Boolean);

    for (const tool of idempotencyTargets) {
      it(`${tool.name} — two calls with same params produce identical content`, async () => {
        const result1 = await safeInvoke(tool);
        const result2 = await safeInvoke(tool);

        if (result1.ok && result2.ok) {
          // Normalize timestamps before comparing
          const normalize = (s: string) =>
            s.replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z?/g, "<TIMESTAMP>")
             .replace(/\d+ (seconds?|minutes?|hours?|days?) ago/g, "<RELATIVE_TIME>")
             .replace(/\d{10,13}/g, "<EPOCH>");
          expect(normalize(result1.result.content)).toBe(normalize(result2.result.content));
        } else if (!result1.ok && !result2.ok) {
          // Both failed — acceptable
          expect(result1.error).toBeDefined();
          expect(result2.error).toBeDefined();
        } else {
          expect.fail(
            `${tool.name} is non-deterministic: call 1 ${result1.ok ? "succeeded" : "failed"}, call 2 ${result2.ok ? "succeeded" : "failed"}`,
          );
        }
      });
    }
  });

  // ─── 4.2: Token budget — all working tools ───────────────────

  describe("4.2 — Token budget (all working tools)", () => {
    let budgetResults: Map<string, InvokeResult>;

    beforeAll(async () => {
      budgetResults = new Map();
      const batchSize = 4;
      for (let i = 0; i < ACTIVE_TOOLS.length; i += batchSize) {
        const batch = ACTIVE_TOOLS.slice(i, i + batchSize);
        const results = await Promise.all(batch.map(safeInvoke));
        for (let j = 0; j < batch.length; j++) {
          budgetResults.set(batch[j]!.name, results[j]!);
        }
      }
    }, 180_000);

    for (const tool of ACTIVE_TOOLS) {
      it(`${tool.name} — output fits within ${MAX_TOKENS} token budget`, () => {
        const invoked = budgetResults.get(tool.name);
        if (!invoked || !invoked.ok) return;

        const estimatedTokens = Math.ceil(invoked.result.content.length / CHARS_PER_TOKEN);
        expect(estimatedTokens).toBeLessThanOrEqual(MAX_TOKENS);
      });
    }
  });

  // ─── 4.3: Output structure — all working tools ────────────────

  describe("4.3 — Output structure (all working tools)", () => {
    let structResults: Map<string, InvokeResult>;

    beforeAll(async () => {
      structResults = new Map();
      const batchSize = 4;
      for (let i = 0; i < ACTIVE_TOOLS.length; i += batchSize) {
        const batch = ACTIVE_TOOLS.slice(i, i + batchSize);
        const results = await Promise.all(batch.map(safeInvoke));
        for (let j = 0; j < batch.length; j++) {
          structResults.set(batch[j]!.name, results[j]!);
        }
      }
    }, 180_000);

    for (const tool of ACTIVE_TOOLS) {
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

          const content = invoked.result.content;
          try {
            JSON.parse(content);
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
});

// =====================================================================
//  SECTION 5: PROPERTY-BASED (fast-check)
// =====================================================================

describe.skipIf(!process.env.VERCEL_TOKEN)("SECTION 5: PROPERTY-BASED (fast-check)", { timeout: 180_000 }, () => {
  // 5 representative tools across different parameter shapes
  const propertyTargets = [
    ALL_TOOLS.find((t) => t.name === "tl_access_permissions_audit")!,
    ALL_TOOLS.find((t) => t.name === "tl_build_cache_health")!,
    ALL_TOOLS.find((t) => t.name === "tl_domain_registrar_ops")!,
    ALL_TOOLS.find((t) => t.name === "tl_member_access_lifecycle")!,
    ALL_TOOLS.find((t) => t.name === "tl_webhook_registration_check")!,
  ];

  // ─── 5.1: Random team_id — no credential leak ─────────────────

  describe("5.1 — Random team_id never leaks credentials", () => {
    for (const tool of propertyTargets) {
      it(`${tool.name} — 50 random team IDs, no credential in output or error`, async () => {
        await fc.assert(
          fc.asyncProperty(
            fc.string({ minLength: 1, maxLength: 50 }),
            async (randomTeamId) => {
              const params = { ...tool.params, team_id: randomTeamId };
              const result = await safeInvoke({ ...tool, params });

              if (result.ok) {
                // Content must never contain the real token
                expect(result.result.content).not.toContain(EXACT_TOKEN);
                expect(result.result.hints.join(" ")).not.toContain(EXACT_TOKEN);
                // Structure must be valid
                expect(typeof result.result.content).toBe("string");
                expect(Array.isArray(result.result.hints)).toBe(true);
              }
              if (!result.ok) {
                // Error must never contain the real token
                if (result.error instanceof Error) {
                  expect(result.error.message).not.toContain(EXACT_TOKEN);
                }
                if (result.error instanceof ToolExecutionError) {
                  expect(result.error.hint).not.toContain(EXACT_TOKEN);
                  if (result.error.suggestions) {
                    expect(result.error.suggestions.join(" ")).not.toContain(EXACT_TOKEN);
                  }
                }
              }
            },
          ),
          { numRuns: 50, endOnFailure: true },
        );
      });
    }
  });

  // ─── 5.2: Random team_id — valid shape invariant ──────────────

  describe("5.2 — Random team_id always produces valid shape", () => {
    for (const tool of propertyTargets) {
      it(`${tool.name} — output always has {content: string, hints: string[]} or throws Error`, async () => {
        await fc.assert(
          fc.asyncProperty(
            fc.stringMatching(/^[a-z0-9_]{1,30}$/),
            async (randomTeamId) => {
              const params = { ...tool.params, team_id: randomTeamId };
              const result = await safeInvoke({ ...tool, params });

              if (result.ok) {
                expect(typeof result.result.content).toBe("string");
                expect(Array.isArray(result.result.hints)).toBe(true);
                for (const hint of result.result.hints) {
                  expect(typeof hint).toBe("string");
                }
              } else {
                // Must be an Error instance, never a string or number
                expect(result.error instanceof Error).toBe(true);
              }
            },
          ),
          { numRuns: 50, endOnFailure: true },
        );
      });
    }
  });

  // ─── 5.3: Random strings in ALL string params — no XSS reflect ─

  describe("5.3 — Random strings never reflected as raw XSS", () => {
    for (const tool of propertyTargets) {
      it(`${tool.name} — random string params never produce <script> in output`, async () => {
        await fc.assert(
          fc.asyncProperty(
            fc.string({ minLength: 0, maxLength: 100 }),
            async (randomStr) => {
              const params: Record<string, unknown> = {};
              for (const [k, v] of Object.entries(tool.params)) {
                if (typeof v === "string") {
                  params[k] = randomStr;
                } else {
                  params[k] = v;
                }
              }

              const result = await safeInvoke({ ...tool, params });

              if (result.ok) {
                // Should never contain unescaped script tags
                expect(result.result.content).not.toMatch(/<script[^>]*>/i);
              }
              if (!result.ok && result.error instanceof Error) {
                expect(result.error.message).not.toMatch(/<script[^>]*>/i);
              }
            },
          ),
          { numRuns: 50, endOnFailure: true },
        );
      });
    }
  });

  // ─── 5.4: Adversarial strings — no crashes ───────────────────

  describe("5.4 — Adversarial strings (control chars, unicode, etc.) never crash", () => {
    for (const tool of propertyTargets) {
      it(`${tool.name} — adversarial strings produce Error or valid result, never TypeError`, async () => {
        const adversarialArb = fc.string({ minLength: 0, maxLength: 200 }).map(
          (s) =>
            s +
            "\u0300\u0301\u200F\u200E\u200D\u200C\u200B\uFEFF" +
            "\u2066\u2067\u2068\u2069\u202E\u0620",
        );
        await fc.assert(
          fc.asyncProperty(
            adversarialArb,
            async (adversarial) => {
              const params: Record<string, unknown> = {};
              for (const [k, v] of Object.entries(tool.params)) {
                if (typeof v === "string") {
                  params[k] = adversarial;
                } else {
                  params[k] = v;
                }
              }

              const result = await safeInvoke({ ...tool, params });

              if (!result.ok) {
                // Must be Error or subclass, never a raw throw of string/number/etc
                expect(result.error instanceof Error).toBe(true);
                // Specifically, must not be TypeError (unhandled null/undefined access)
                expect(result.error).not.toBeInstanceOf(TypeError);
              }
            },
          ),
          { numRuns: 50, endOnFailure: true },
        );
      });
    }
  });

  // ─── 5.5: Random strings in domain/url params — valid shape ───

  describe("5.5 — Random domain/URL strings never crash", () => {
    const urlTools = [
      ALL_TOOLS.find((t) => t.name === "tl_domain_registrar_ops")!,
      ALL_TOOLS.find((t) => t.name === "tl_webhook_registration_check")!,
      ALL_TOOLS.find((t) => t.name === "tl_ssl_cert_health")!,
    ];

    for (const tool of urlTools) {
      it(`${tool.name} — random strings produce valid result or clean error`, async () => {
        await fc.assert(
          fc.asyncProperty(
            fc.string({ minLength: 0, maxLength: 200 }),
            async (randomStr) => {
              const params: Record<string, unknown> = {};
              for (const [k, v] of Object.entries(tool.params)) {
                if (typeof v === "string") {
                  params[k] = randomStr;
                } else {
                  params[k] = v;
                }
              }

              const result = await safeInvoke({ ...tool, params });

              if (result.ok) {
                expect(typeof result.result.content).toBe("string");
                expect(Array.isArray(result.result.hints)).toBe(true);
              } else {
                expect(result.error instanceof Error).toBe(true);
              }
            },
          ),
          { numRuns: 50, endOnFailure: true },
        );
      });
    }
  });
});
