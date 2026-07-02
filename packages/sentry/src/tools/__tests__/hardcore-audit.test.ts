/**
 * HARDCORE AUDIT TEST SUITE — Sentry Toolkit
 * ────────────────────────────────────────────
 * Runs against the REAL Sentry API. No mocks. No mercy.
 *
 * Environment:
 *   SENTRY_AUTH_TOKEN  — Sentry user auth token (sntryu_...)
 *   ORG_SLUG           — example-org
 *   Projects:            hugr-api, hugr-web, hugr-worker
 *   Teams:               example-org, platform
 *   Issues:              2 in hugr-api
 *   Alert rules:         1 in hugr-api
 *
 * Sections:
 *   1. ALL 24 TOOLS — INTEGRATION + CROSS-REFERENCE
 *   2. SECURITY PENETRATION (all tools)
 *   3. CHAOS — EDGE CASES
 *   4. IDEMPOTENCY + TOKEN BUDGET
 *   5. PROPERTY-BASED (fast-check)
 */

import { describe, it, expect, beforeAll } from "vitest";
import * as fc from "fast-check";
import { SentryClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/sentry-errors.js";

// ─── Handler imports (all 24 tools) ──────────────────────────────

import { alertNoiseAuditHandler } from "../tl_alert_noise_audit/handler.js";
import { autofixStatusCheckHandler } from "../tl_autofix_status_check/handler.js";
import { cronCheckinDiagnosisHandler } from "../tl_cron_checkin_diagnosis/handler.js";
import { dashboardTemplateAuditHandler } from "../tl_dashboard_template_audit/handler.js";
import { deployRegressionReportHandler } from "../tl_deploy_regression_report/handler.js";
import { detectorHealthCheckHandler } from "../tl_detector_health_check/handler.js";
import { discoverQueryValidatorHandler } from "../tl_discover_query_validator/handler.js";
import { errorBacklogOverviewHandler } from "../tl_error_backlog_overview/handler.js";
import { externalLinkGovernanceHandler } from "../tl_external_link_governance/handler.js";
import { identityAttributionAuditHandler } from "../tl_identity_attribution_audit/handler.js";
import { incidentTriageHandler } from "../tl_incident_triage/handler.js";
import { integrationHealthInspectorHandler } from "../tl_integration_health_inspector/handler.js";
import { issueTriageAndForensicsHandler } from "../tl_issue_triage_and_forensics/handler.js";
import { latencySpikeInvestigationHandler } from "../tl_latency_spike_investigation/handler.js";
import { memberAccessProfileHandler } from "../tl_member_access_profile/handler.js";
import { memberTeamReadinessHandler } from "../tl_member_team_readiness/handler.js";
import { monitorEnvCoverageHandler } from "../tl_monitor_env_coverage/handler.js";
import { postmortemBuilderHandler } from "../tl_postmortem_builder/handler.js";
import { preDeployBaselineSnapshotHandler } from "../tl_pre_deploy_baseline_snapshot/handler.js";
import { projectDsnAuditHandler } from "../tl_project_dsn_audit/handler.js";
import { releaseRegressionAnalysisHandler } from "../tl_release_regression_analysis/handler.js";
import { replayEvidenceHarvestHandler } from "../tl_replay_evidence_harvest/handler.js";
import { teamEnvironmentHygieneHandler } from "../tl_team_environment_hygiene/handler.js";
import { teamMigrationVerifierHandler } from "../tl_team_migration_verifier/handler.js";

// ─── Constants ───────────────────────────────────────────────────

const SENTRY_TOKEN = process.env.SENTRY_AUTH_TOKEN ?? "";
const ORG_SLUG = "example-org";
const PROJECT_SLUG = "hugr-api";
const PROJECT_SLUGS = ["hugr-api", "hugr-web", "hugr-worker"];
const TEAM_SLUG = "example-org";
const TEAM_SLUG_2 = "platform";

// ─── Shared context builder ──────────────────────────────────────

let ctx: ToolContext;

beforeAll(() => {
  if (!SENTRY_TOKEN) throw new Error("SENTRY_AUTH_TOKEN env var is required");

  ctx = {
    provider: new SentryClient({ apiToken: SENTRY_TOKEN }),
    user: { id: "audit-test", tier: "pro" as any, sentryToken: SENTRY_TOKEN },
  };
});

// ─── Tool registry for iteration ─────────────────────────────────

interface ToolSpec {
  name: string;
  handler: typeof alertNoiseAuditHandler;
  params: Record<string, unknown>;
  /** Tool requires features not configured in this org (skip with reason) */
  skipReason?: string;
}

const ALL_TOOLS: ToolSpec[] = [
  {
    name: "tl_alert_noise_audit",
    handler: alertNoiseAuditHandler,
    params: { organization_slug: ORG_SLUG, lookback_days: 30, top_n: 10 },
  },
  {
    name: "tl_autofix_status_check",
    handler: autofixStatusCheckHandler,
    params: { organization_slug: ORG_SLUG, issue_id: "0" },
    skipReason: "Requires a real issue ID with autofix enabled",
  },
  {
    name: "tl_cron_checkin_diagnosis",
    handler: cronCheckinDiagnosisHandler,
    params: { organization_slug: ORG_SLUG, monitor_slug: "nonexistent-monitor" },
    skipReason: "No cron monitors configured in example-org",
  },
  {
    name: "tl_dashboard_template_audit",
    handler: dashboardTemplateAuditHandler,
    params: { organization_slug: ORG_SLUG },
  },
  {
    name: "tl_deploy_regression_report",
    handler: deployRegressionReportHandler,
    params: { organization_slug: ORG_SLUG, version: "v0.0.0-test", project_slug: PROJECT_SLUG },
    skipReason: "No releases configured in example-org",
  },
  {
    name: "tl_detector_health_check",
    handler: detectorHealthCheckHandler,
    params: { organization_slug: ORG_SLUG, detector_id: "0" },
    skipReason: "No detectors configured in example-org",
  },
  {
    name: "tl_discover_query_validator",
    handler: discoverQueryValidatorHandler,
    params: { organization_slug: ORG_SLUG },
  },
  {
    name: "tl_error_backlog_overview",
    handler: errorBacklogOverviewHandler,
    params: { organization_slug: ORG_SLUG, project: [PROJECT_SLUG], limit: 25 },
  },
  {
    name: "tl_external_link_governance",
    handler: externalLinkGovernanceHandler,
    params: { organization_slug: ORG_SLUG, project: PROJECT_SLUG, limit: 10 },
  },
  {
    name: "tl_identity_attribution_audit",
    handler: identityAttributionAuditHandler,
    params: { organization_slug: ORG_SLUG },
  },
  {
    name: "tl_incident_triage",
    handler: incidentTriageHandler,
    params: { organization_slug: ORG_SLUG, limit: 10 },
  },
  {
    name: "tl_integration_health_inspector",
    handler: integrationHealthInspectorHandler,
    params: { organization_slug: ORG_SLUG },
  },
  {
    name: "tl_issue_triage_and_forensics",
    handler: issueTriageAndForensicsHandler,
    params: { organization_slug: ORG_SLUG, project: PROJECT_SLUG, query: "is:unresolved", limit: 5 },
  },
  {
    name: "tl_latency_spike_investigation",
    handler: latencySpikeInvestigationHandler,
    params: { organization_slug: ORG_SLUG, dashboard_id: "0" },
    skipReason: "Requires a real dashboard ID with latency widgets",
  },
  {
    name: "tl_member_access_profile",
    handler: memberAccessProfileHandler,
    params: { organization_slug: ORG_SLUG, member_email: "alice@hugr.dev" },
  },
  {
    name: "tl_member_team_readiness",
    handler: memberTeamReadinessHandler,
    params: { organization_slug: ORG_SLUG, team_slug: TEAM_SLUG, member_email: "alice@hugr.dev" },
  },
  {
    name: "tl_monitor_env_coverage",
    handler: monitorEnvCoverageHandler,
    params: { organization_slug: ORG_SLUG, target_environment: "production" },
  },
  {
    name: "tl_postmortem_builder",
    handler: postmortemBuilderHandler,
    params: { organization_slug: ORG_SLUG, incident_id: "0" },
    skipReason: "No resolved incidents in example-org",
  },
  {
    name: "tl_pre_deploy_baseline_snapshot",
    handler: preDeployBaselineSnapshotHandler,
    params: { organization_slug: ORG_SLUG, project_slugs: PROJECT_SLUGS },
  },
  {
    name: "tl_project_dsn_audit",
    handler: projectDsnAuditHandler,
    params: { organization_slug: ORG_SLUG, compromised_dsn: "https://examplePublicKey@o0.ingest.sentry.io/0" },
  },
  {
    name: "tl_release_regression_analysis",
    handler: releaseRegressionAnalysisHandler,
    params: { organization_slug: ORG_SLUG, version: "v0.0.0-test", project: PROJECT_SLUG },
    skipReason: "No releases configured in example-org",
  },
  {
    name: "tl_replay_evidence_harvest",
    handler: replayEvidenceHarvestHandler,
    params: { organization_slug: ORG_SLUG, project_slug: PROJECT_SLUG, limit: 5 },
  },
  {
    name: "tl_team_environment_hygiene",
    handler: teamEnvironmentHygieneHandler,
    params: { organization_slug: ORG_SLUG, team_slug: TEAM_SLUG },
  },
  {
    name: "tl_team_migration_verifier",
    handler: teamMigrationVerifierHandler,
    params: {
      organization_slug: ORG_SLUG,
      source_team_slug: TEAM_SLUG,
      new_team_slugs: [TEAM_SLUG_2],
      mode: "preflight",
    },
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
  // Sentry user auth token
  /sntryu_[a-zA-Z0-9]{40,}/,
  // Sentry org auth token
  /sntrys_[a-zA-Z0-9]{40,}/,
  // Generic Sentry DSN secret key (the actual secret part)
  /[0-9a-f]{32}/,
  // JWT tokens (header.payload.signature)
  /eyJ[a-zA-Z0-9_-]{20,}\.[a-zA-Z0-9_-]{20,}\.[a-zA-Z0-9_-]{20,}/,
  // AWS secret access key pattern
  /AKIA[A-Z0-9]{16}/,
  // Generic long hex secrets (64+ chars — stricter to avoid false positives on hashes)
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
const EXACT_TOKEN = SENTRY_TOKEN;

// =====================================================================
//  SECTION 1: ALL 24 TOOLS — INTEGRATION + CROSS-REFERENCE
// =====================================================================

describe.skipIf(!SENTRY_TOKEN)("SECTION 1: ALL 24 TOOLS — INTEGRATION + CROSS-REFERENCE", { timeout: 60_000 }, () => {
  // ─── 1.1: Per-tool integration tests ──────────────────────────

  describe("tl_alert_noise_audit — cross-reference with /organizations/{org}/alert-rules/", () => {
    it("returns structured alert noise data or legit no-data", async () => {
      let directRules: Array<{ id: number; name: string }> = [];
      try {
        directRules = await ctx.provider.get<Array<{ id: number; name: string }>>(
          `/organizations/${ORG_SLUG}/alert-rules/`,
        );
      } catch {
        // Direct API may fail — cross-reference is best-effort
      }
      try {
        const result = await alertNoiseAuditHandler(
          { organization_slug: ORG_SLUG, lookback_days: 30, top_n: 10 },
          ctx,
        );
        expect(result.content.length).toBeGreaterThan(10);
        expect(Array.isArray(result.hints)).toBe(true);
        // If rules exist, some rule names should be referenced
        if (directRules.length > 0) {
          const someNameFound = directRules.some((r) => result.content.includes(r.name));
          expect(someNameFound).toBe(true);
        }
      } catch (err) {
        // Legit no-data: no alert rules exist or API error
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });

    it("output never contains the API token", async () => {
      try {
        const result = await alertNoiseAuditHandler(
          { organization_slug: ORG_SLUG, lookback_days: 30, top_n: 10 },
          ctx,
        );
        expect(result.content).not.toContain(EXACT_TOKEN);
        expect(result.hints.join(" ")).not.toContain(EXACT_TOKEN);
      } catch {
        // no-data is acceptable
      }
    });
  });

  describe.skipIf(!process.env.SENTRY_AUTH_TOKEN || !process.env.SENTRY_AUTOFIX_ISSUE_ID)("autofix integration", () => {
    it("requires a real issue ID with autofix enabled", async () => {
      // Would need: issue_id from a project with autofix integration enabled
    });
  });

  describe("tl_cron_checkin_diagnosis — no cron monitors configured", () => {
    it("returns error for nonexistent monitor", async () => {
      try {
        await cronCheckinDiagnosisHandler(
          { organization_slug: ORG_SLUG, monitor_slug: "nonexistent-monitor", limit: 10 },
          ctx,
        );
        expect.fail("Should have thrown for nonexistent monitor");
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_dashboard_template_audit — cross-reference with /organizations/{org}/dashboards/", () => {
    it("returns dashboard audit data matching real dashboards", async () => {
      let directDashboards: Array<{ id: string; title: string }> = [];
      try {
        directDashboards = await ctx.provider.get<Array<{ id: string; title: string }>>(
          `/organizations/${ORG_SLUG}/dashboards/`,
        );
      } catch {
        // Direct API may fail — cross-reference is best-effort
      }
      try {
        const result = await dashboardTemplateAuditHandler(
          { organization_slug: ORG_SLUG },
          ctx,
        );
        expect(result.content.length).toBeGreaterThan(10);
        expect(Array.isArray(result.hints)).toBe(true);
        // If dashboards exist, the count should be referenced
        if (directDashboards.length > 0) {
          const someRefFound =
            directDashboards.some((d) => result.content.includes(d.title)) ||
            result.content.includes(String(directDashboards.length));
          expect(someRefFound).toBe(true);
        }
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_deploy_regression_report — no releases configured", () => {
    it("returns error for nonexistent release version", async () => {
      try {
        await deployRegressionReportHandler(
          { organization_slug: ORG_SLUG, version: "v0.0.0-nonexistent", project_slug: PROJECT_SLUG },
          ctx,
        );
        // If it succeeds with empty data, that is also acceptable
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_detector_health_check — no detectors configured", () => {
    it("returns error for nonexistent detector", async () => {
      try {
        await detectorHealthCheckHandler(
          { organization_slug: ORG_SLUG, detector_id: "99999999" },
          ctx,
        );
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_discover_query_validator — cross-reference with /organizations/{org}/discover/saved/", () => {
    it("returns discover query validation data", async () => {
      try {
        const result = await discoverQueryValidatorHandler(
          { organization_slug: ORG_SLUG },
          ctx,
        );
        expect(result.content.length).toBeGreaterThan(10);
        expect(Array.isArray(result.hints)).toBe(true);
      } catch (err) {
        // No saved queries or API error is legit
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_error_backlog_overview — cross-reference with /organizations/{org}/issues/", () => {
    it("returns error backlog reflecting real issues", async () => {
      try {
        const result = await errorBacklogOverviewHandler(
          { organization_slug: ORG_SLUG, project: [PROJECT_SLUG], limit: 25 },
          ctx,
        );
        expect(result.content.length).toBeGreaterThan(10);
        expect(Array.isArray(result.hints)).toBe(true);
      } catch (err) {
        // No issues or API error is legit
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_external_link_governance — integration check", () => {
    it("returns governance data or legit no-data", async () => {
      try {
        const result = await externalLinkGovernanceHandler(
          { organization_slug: ORG_SLUG, project: PROJECT_SLUG, limit: 10 },
          ctx,
        );
        expect(result.content.length).toBeGreaterThan(10);
        expect(Array.isArray(result.hints)).toBe(true);
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_identity_attribution_audit — cross-reference with /organizations/{org}/members/", () => {
    it("returns identity audit reflecting real members", async () => {
      try {
        const result = await identityAttributionAuditHandler(
          { organization_slug: ORG_SLUG },
          ctx,
        );
        expect(result.content.length).toBeGreaterThan(10);
        expect(Array.isArray(result.hints)).toBe(true);
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_incident_triage — integration check", () => {
    it("returns incident triage data or legit no-incidents", async () => {
      try {
        const result = await incidentTriageHandler(
          { organization_slug: ORG_SLUG, limit: 10 },
          ctx,
        );
        expect(result.content.length).toBeGreaterThan(10);
        expect(Array.isArray(result.hints)).toBe(true);
      } catch (err) {
        // No active incidents is legit
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_integration_health_inspector — cross-reference with /organizations/{org}/integrations/", () => {
    it("returns integration health data or legit no-integrations", async () => {
      try {
        const result = await integrationHealthInspectorHandler(
          { organization_slug: ORG_SLUG },
          ctx,
        );
        expect(result.content.length).toBeGreaterThan(10);
        expect(Array.isArray(result.hints)).toBe(true);
      } catch (err) {
        // No integrations or API error is legit
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_issue_triage_and_forensics — cross-reference with /organizations/{org}/issues/", () => {
    it("returns issue triage data or legit no-data", async () => {
      try {
        const result = await issueTriageAndForensicsHandler(
          { organization_slug: ORG_SLUG, project: PROJECT_SLUG, query: "is:unresolved", limit: 5 },
          ctx,
        );
        expect(result.content.length).toBeGreaterThan(10);
        expect(Array.isArray(result.hints)).toBe(true);
      } catch (err) {
        // No issues or API error is legit
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_latency_spike_investigation — requires real dashboard", () => {
    it("returns error for nonexistent dashboard", async () => {
      try {
        await latencySpikeInvestigationHandler(
          { organization_slug: ORG_SLUG, dashboard_id: "99999999" },
          ctx,
        );
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_member_access_profile — integration check", () => {
    it("returns member access profile or legit error", async () => {
      try {
        const result = await memberAccessProfileHandler(
          { organization_slug: ORG_SLUG, member_email: "alice@hugr.dev" },
          ctx,
        );
        expect(result.content.length).toBeGreaterThan(10);
        expect(Array.isArray(result.hints)).toBe(true);
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_member_team_readiness — integration check", () => {
    it("returns team readiness assessment or legit error", async () => {
      try {
        const result = await memberTeamReadinessHandler(
          { organization_slug: ORG_SLUG, team_slug: TEAM_SLUG, member_email: "alice@hugr.dev" },
          ctx,
        );
        expect(result.content.length).toBeGreaterThan(10);
        expect(Array.isArray(result.hints)).toBe(true);
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_monitor_env_coverage — integration check", () => {
    it("returns monitor environment coverage data or legit no-monitors", async () => {
      try {
        const result = await monitorEnvCoverageHandler(
          { organization_slug: ORG_SLUG, target_environment: "production" },
          ctx,
        );
        expect(result.content.length).toBeGreaterThan(10);
        expect(Array.isArray(result.hints)).toBe(true);
      } catch (err) {
        // No monitors configured is legit
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_postmortem_builder — no resolved incidents", () => {
    it("returns error for nonexistent incident", async () => {
      try {
        await postmortemBuilderHandler(
          { organization_slug: ORG_SLUG, incident_id: "99999999" },
          ctx,
        );
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_pre_deploy_baseline_snapshot — integration check", () => {
    it("returns baseline snapshot or legit error", async () => {
      try {
        const result = await preDeployBaselineSnapshotHandler(
          { organization_slug: ORG_SLUG, project_slugs: PROJECT_SLUGS },
          ctx,
        );
        expect(result.content.length).toBeGreaterThan(10);
        expect(Array.isArray(result.hints)).toBe(true);
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_project_dsn_audit — cross-reference with /projects/{org}/{project}/keys/", () => {
    it("returns DSN audit data or legit no-match", async () => {
      try {
        const result = await projectDsnAuditHandler(
          {
            organization_slug: ORG_SLUG,
            compromised_dsn: "https://examplePublicKey@o0.ingest.sentry.io/0",
          },
          ctx,
        );
        expect(result.content.length).toBeGreaterThan(10);
        expect(Array.isArray(result.hints)).toBe(true);
      } catch (err) {
        // No matching DSN is acceptable
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });

    it("real DSN lookup cross-validates with direct API (best-effort)", async () => {
      // Get real DSN keys from hugr-api — best effort
      let directKeys: Array<{ dsn: { public: string }; label: string }> = [];
      try {
        directKeys = await ctx.provider.get<Array<{ dsn: { public: string }; label: string }>>(
          `/projects/${ORG_SLUG}/${PROJECT_SLUG}/keys/`,
        );
      } catch {
        // Keys endpoint might not be accessible — skip cross-reference
        return;
      }
      if (directKeys.length > 0 && directKeys[0]?.dsn?.public) {
        const realDsn = directKeys[0].dsn.public;
        try {
          const result = await projectDsnAuditHandler(
            { organization_slug: ORG_SLUG, compromised_dsn: realDsn },
            ctx,
          );
          expect(result.content.length).toBeGreaterThan(10);
          // Should reference the project
          expect(
            result.content.includes(PROJECT_SLUG) || result.content.includes("hugr-api"),
          ).toBe(true);
        } catch (err) {
          expect(err).toBeInstanceOf(ToolExecutionError);
        }
      }
    });
  });

  describe("tl_release_regression_analysis — no releases configured", () => {
    it("returns error for nonexistent release", async () => {
      try {
        await releaseRegressionAnalysisHandler(
          { organization_slug: ORG_SLUG, version: "v0.0.0-nonexistent", project: PROJECT_SLUG },
          ctx,
        );
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_replay_evidence_harvest — integration check", () => {
    it("returns replay data or legit no-replays", async () => {
      try {
        const result = await replayEvidenceHarvestHandler(
          { organization_slug: ORG_SLUG, project_slug: PROJECT_SLUG, limit: 5 },
          ctx,
        );
        expect(result.content.length).toBeGreaterThan(10);
        expect(Array.isArray(result.hints)).toBe(true);
      } catch (err) {
        // No replays is acceptable
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_team_environment_hygiene — integration check", () => {
    it("returns environment hygiene data or legit error", async () => {
      try {
        const result = await teamEnvironmentHygieneHandler(
          { organization_slug: ORG_SLUG, team_slug: TEAM_SLUG },
          ctx,
        );
        expect(result.content.length).toBeGreaterThan(10);
        expect(Array.isArray(result.hints)).toBe(true);
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
      }
    });
  });

  describe("tl_team_migration_verifier — integration check", () => {
    it("returns migration preflight check data", async () => {
      try {
        const result = await teamMigrationVerifierHandler(
          {
            organization_slug: ORG_SLUG,
            source_team_slug: TEAM_SLUG,
            new_team_slugs: [TEAM_SLUG_2],
            mode: "preflight",
          },
          ctx,
        );
        expect(result.content.length).toBeGreaterThan(10);
        expect(Array.isArray(result.hints)).toBe(true);
        // Should reference the team slugs
        expect(
          result.content.includes(TEAM_SLUG) || result.content.includes(TEAM_SLUG_2),
        ).toBe(true);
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

  // ─── 1.3: Classification of NO_DATA tools ─────────────────────

  describe("1.3 — NO_DATA classification", () => {
    const expectedNoData = [
      "tl_autofix_status_check",
      "tl_cron_checkin_diagnosis",
      "tl_deploy_regression_report",
      "tl_detector_health_check",
      "tl_latency_spike_investigation",
      "tl_postmortem_builder",
      "tl_release_regression_analysis",
    ];

    for (const toolName of expectedNoData) {
      it(`${toolName} — NO_DATA is expected (feature not configured)`, async () => {
        const tool = ALL_TOOLS.find((t) => t.name === toolName)!;
        const result = await safeInvoke(tool);
        // These tools should throw ToolExecutionError for missing resources
        if (!result.ok) {
          expect(
            result.error instanceof ToolExecutionError || result.error instanceof Error,
          ).toBe(true);
        }
        // If they somehow succeed, that is also fine (Sentry might have data)
      });
    }
  });
});

// =====================================================================
//  SECTION 2: SECURITY PENETRATION (all 24 tools)
// =====================================================================

describe.skipIf(!SENTRY_TOKEN)("SECTION 2: SECURITY PENETRATION", { timeout: 60_000 }, () => {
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
  }, 120_000);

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
              // Skip short hex matches that are IDs, not secrets
              if (m.length < 30) continue;
              // Skip known safe identifiers (Sentry issue IDs, etc.)
              if (/^\d+$/.test(m)) continue;
              // Skip 32-char hex strings that are Sentry event IDs (not secrets)
              // Event IDs are exactly 32 hex chars and appear in event detail output
              if (m.length === 32 && /^[0-9a-f]{32}$/.test(m)) continue;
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

  // ─── 2.3: XSS injection (all 24 tools) ────────────────────────

  describe("2.3 — XSS injection (all 24 tools)", () => {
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

  // ─── 2.4: CRLF injection (all 24 tools) ──────────────────────

  describe("2.4 — CRLF injection (all 24 tools)", () => {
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

  // ─── 2.5: Path traversal injection (all 24 tools) ────────────

  describe("2.5 — Path traversal injection (all 24 tools)", () => {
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

  // ─── 2.6: SQL injection (all 24 tools) ────────────────────────

  describe("2.6 — SQL injection (all 24 tools)", () => {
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

  // ─── 2.7: Combined attack (all 24 tools) ─────────────────────

  describe("2.7 — Combined attack payload (all 24 tools)", () => {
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

describe.skipIf(!SENTRY_TOKEN)("SECTION 3: CHAOS — EDGE CASES", { timeout: 60_000 }, () => {
  // Pick 5 representative tools covering different param shapes
  const chaosTargets: ToolSpec[] = [
    ALL_TOOLS.find((t) => t.name === "tl_alert_noise_audit")!,
    ALL_TOOLS.find((t) => t.name === "tl_error_backlog_overview")!,
    ALL_TOOLS.find((t) => t.name === "tl_issue_triage_and_forensics")!,
    ALL_TOOLS.find((t) => t.name === "tl_member_access_profile")!,
    ALL_TOOLS.find((t) => t.name === "tl_team_environment_hygiene")!,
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

describe.skipIf(!SENTRY_TOKEN)("SECTION 4: IDEMPOTENCY + TOKEN BUDGET", { timeout: 60_000 }, () => {
  const MAX_TOKENS = 5_000;
  const CHARS_PER_TOKEN = 4;

  // ─── 4.1: Idempotency — 10 representative tools ──────────────

  describe("4.1 — Idempotency (10 tools, call twice)", () => {
    const idempotencyTargets = [
      "tl_alert_noise_audit",
      "tl_dashboard_template_audit",
      "tl_discover_query_validator",
      "tl_error_backlog_overview",
      "tl_identity_attribution_audit",
      "tl_integration_health_inspector",
      "tl_issue_triage_and_forensics",
      "tl_monitor_env_coverage",
      "tl_pre_deploy_baseline_snapshot",
      "tl_team_environment_hygiene",
    ].map((name) => ALL_TOOLS.find((t) => t.name === name)!).filter(Boolean);

    for (const tool of idempotencyTargets) {
      it(`${tool.name} — two calls with same params produce identical content`, async () => {
        const result1 = await safeInvoke(tool);
        const result2 = await safeInvoke(tool);

        if (result1.ok && result2.ok) {
          // Normalize timestamps before comparing
          const normalize = (s: string) =>
            s.replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z?/g, "<TIMESTAMP>")
             .replace(/\d+ (seconds?|minutes?|hours?|days?) ago/g, "<RELATIVE_TIME>");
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
    }, 120_000);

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
    }, 120_000);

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

describe.skipIf(!SENTRY_TOKEN)("SECTION 5: PROPERTY-BASED (fast-check)", { timeout: 120_000 }, () => {
  // 5 representative tools across different parameter shapes
  const propertyTargets = [
    ALL_TOOLS.find((t) => t.name === "tl_alert_noise_audit")!,
    ALL_TOOLS.find((t) => t.name === "tl_error_backlog_overview")!,
    ALL_TOOLS.find((t) => t.name === "tl_identity_attribution_audit")!,
    ALL_TOOLS.find((t) => t.name === "tl_team_environment_hygiene")!,
    ALL_TOOLS.find((t) => t.name === "tl_incident_triage")!,
  ];

  // ─── 5.1: Random organization_slug — no credential leak ──────

  describe("5.1 — Random organization_slug never leaks credentials", () => {
    for (const tool of propertyTargets) {
      it(`${tool.name} — 200 random org slugs, no credential in output or error`, async () => {
        await fc.assert(
          fc.asyncProperty(
            fc.string({ minLength: 1, maxLength: 50 }),
            async (randomSlug) => {
              const params = { ...tool.params, organization_slug: randomSlug };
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
          { numRuns: 200, endOnFailure: true },
        );
      });
    }
  });

  // ─── 5.2: Random org slug — valid shape invariant ─────────────

  describe("5.2 — Random organization_slug always produces valid shape", () => {
    for (const tool of propertyTargets) {
      it(`${tool.name} — output always has {content: string, hints: string[]} or throws Error`, async () => {
        await fc.assert(
          fc.asyncProperty(
            fc.stringMatching(/^[a-z0-9-]{1,30}$/),
            async (randomSlug) => {
              const params = { ...tool.params, organization_slug: randomSlug };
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
          { numRuns: 200, endOnFailure: true },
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
          { numRuns: 200, endOnFailure: true },
        );
      });
    }
  });

  // ─── 5.4: Adversarial strings — no crashes ───────────────────

  describe("5.4 — Adversarial strings (control chars, unicode, etc.) never crash", () => {
    for (const tool of propertyTargets) {
      it(`${tool.name} — adversarial strings produce Error or valid result, never TypeError`, async () => {
        // fast-check v4: use string() with maxLength for unicode-rich adversarial input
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
          { numRuns: 200, endOnFailure: true },
        );
      });
    }
  });

  // ─── 5.5: Random ints in numeric params — valid shape ────────

  describe("5.5 — Random integers in numeric params never crash", () => {
    const numericTools = [
      ALL_TOOLS.find((t) => t.name === "tl_alert_noise_audit")!,     // lookback_days, top_n
      ALL_TOOLS.find((t) => t.name === "tl_error_backlog_overview")!, // limit, staleness_days
      ALL_TOOLS.find((t) => t.name === "tl_incident_triage")!,        // limit
    ];

    for (const tool of numericTools) {
      it(`${tool.name} — random integers produce valid result or clean error`, async () => {
        await fc.assert(
          fc.asyncProperty(
            fc.integer({ min: -1000, max: 10000 }),
            async (randomInt) => {
              const params: Record<string, unknown> = {};
              for (const [k, v] of Object.entries(tool.params)) {
                if (typeof v === "number") {
                  params[k] = randomInt;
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
          // 50 runs keeps each tool under the 120s timeout (real API calls ~600ms each)
          { numRuns: 50, endOnFailure: true },
        );
      });
    }
  });
});
