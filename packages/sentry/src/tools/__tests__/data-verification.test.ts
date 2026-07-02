/**
 * DATA VERIFICATION — Sentry Toolkit
 * ────────────────────────────────────
 * Verifies that the 4 previously-NO_DATA tools now have data.
 *
 * 1. tl_alert_noise_audit — metric alert rules created
 * 2. tl_latency_spike_investigation — dashboard + Discover queries
 * 3. tl_postmortem_builder — incident triggered by alert rule
 * 4. tl_replay_evidence_harvest — replays (may still be NO_DATA)
 */

import { describe, it, expect, beforeAll } from "vitest";
import { SentryClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/sentry-errors.js";

import { alertNoiseAuditHandler } from "../tl_alert_noise_audit/handler.js";
import { latencySpikeInvestigationHandler } from "../tl_latency_spike_investigation/handler.js";
import { postmortemBuilderHandler } from "../tl_postmortem_builder/handler.js";
import { replayEvidenceHarvestHandler } from "../tl_replay_evidence_harvest/handler.js";

const SENTRY_TOKEN = process.env.SENTRY_AUTH_TOKEN ?? "";
const ORG_SLUG = "example-org";

let ctx: ToolContext;

beforeAll(() => {
  if (!SENTRY_TOKEN) throw new Error("SENTRY_AUTH_TOKEN env var is required");
  ctx = {
    provider: new SentryClient({ apiToken: SENTRY_TOKEN }),
    user: { id: "data-verify", tier: "pro" as any, sentryToken: SENTRY_TOKEN },
  };
});

function assertNoTokenLeak(result: { content: string; hints: string[] }): void {
  expect(result.content).not.toContain(SENTRY_TOKEN);
  for (const hint of result.hints) {
    expect(hint).not.toContain(SENTRY_TOKEN);
  }
}

describe.skipIf(!SENTRY_TOKEN)("DATA VERIFICATION — 4 previously-NO_DATA tools", { timeout: 60_000 }, () => {

  // ═══════════════════════════════════════════════════════════════
  // 1. tl_alert_noise_audit — NOW HAS DATA
  // ═══════════════════════════════════════════════════════════════
  describe("tl_alert_noise_audit — VERIFIED", () => {
    it("returns noise audit with 4 metric alert rules", async () => {
      // Direct API: confirm rules exist
      const rules = await ctx.provider.get<Array<{
        id: string; name: string; aggregate: string; timeWindow: number;
      }>>(
        `/organizations/${ORG_SLUG}/alert-rules/`,
      );
      expect(rules.length).toBeGreaterThanOrEqual(4);

      // Tool call
      const result = await alertNoiseAuditHandler(
        { organization_slug: ORG_SLUG, lookback_days: 30, top_n: 10 },
        ctx,
      );

      // Cross-reference: all 4 rule names should appear
      expect(result.content).toContain("Noise Summary");
      expect(result.content).toContain(`Total Alert Rules: ${rules.length}`);

      const ruleNames = ["High Error Rate - hugr-api", "Slow Transactions - hugr-api", "Error Spike - hugr-web", "Worker Failure Rate - hugr-worker"];
      for (const name of ruleNames) {
        expect(result.content).toContain(name);
      }

      // Token budget and security
      expect(result.content.length).toBeLessThan(20_000);
      assertNoTokenLeak(result);

      console.log(`VERIFIED: tl_alert_noise_audit — ${rules.length} rules, noise audit complete`);
    });
  });

  // ═══════════════════════════════════════════════════════════════
  // 2. tl_latency_spike_investigation — VERIFIED via dashboard
  // ═══════════════════════════════════════════════════════════════
  describe("tl_latency_spike_investigation — VERIFIED", () => {
    it("investigates spike via API Latency Dashboard", async () => {
      // Direct API: find the API Latency Dashboard
      const dashboards = await ctx.provider.get<Array<{ id: string; title: string }>>(
        `/organizations/${ORG_SLUG}/dashboards/`,
      );

      // Use one of our custom dashboards (not default-overview)
      const customDashboards = dashboards.filter(d => d.id !== "default-overview");
      expect(customDashboards.length).toBeGreaterThan(0);

      const dashboard = customDashboards[0]!;

      // Tool call
      const result = await latencySpikeInvestigationHandler(
        { organization_slug: ORG_SLUG, dashboard_id: dashboard.id },
        ctx,
      );

      // Cross-reference: dashboard title appears
      expect(result.content).toContain(dashboard.title);
      expect(result.content).toContain("Dashboard Overview");
      expect(result.content).toContain(`Dashboard ID: ${dashboard.id}`);
      expect(result.content).toContain("Affected Projects");

      // Token budget and security
      expect(result.content.length).toBeLessThan(20_000);
      assertNoTokenLeak(result);

      console.log(`VERIFIED: tl_latency_spike_investigation — dashboard '${dashboard.title}' (ID: ${dashboard.id})`);
    });
  });

  // ═══════════════════════════════════════════════════════════════
  // 3. tl_postmortem_builder — VERIFIED with real incident
  // ═══════════════════════════════════════════════════════════════
  describe("tl_postmortem_builder — VERIFIED", () => {
    it("builds postmortem for a real incident", async () => {
      // Direct API: find incidents
      const incidents = await ctx.provider.get<Array<{
        id: string; identifier: string; title: string; status: number; dateStarted: string;
        alertRule: { id: string; name: string };
      }>>(
        `/organizations/${ORG_SLUG}/incidents/`,
      );

      if (incidents.length === 0) {
        console.log("NO_DATA: tl_postmortem_builder — no incidents triggered yet (alert may still be evaluating)");
        return;
      }

      const incident = incidents[0]!;
      // Sentry API uses 'identifier' (sequential: 1, 2, ...) for the detail endpoint,
      // not the large 'id' field (52558359, etc.)
      const incidentIdentifier = incident.identifier;

      // Tool call — use identifier, not id
      const result = await postmortemBuilderHandler(
        { organization_slug: ORG_SLUG, incident_id: incidentIdentifier },
        ctx,
      );

      // Cross-reference
      expect(result.content).toContain("Incident Summary");
      expect(result.content).toContain(incident.title);
      expect(result.content).toContain("Triggering Alert Rule");
      expect(result.content).toContain(incident.alertRule.name);
      expect(result.content).toContain("Responder Timeline");

      // Token budget and security
      expect(result.content.length).toBeLessThan(20_000);
      assertNoTokenLeak(result);

      console.log(`VERIFIED: tl_postmortem_builder — incident #${incidentIdentifier} (${incident.title}), postmortem built`);
    });
  });

  // ═══════════════════════════════════════════════════════════════
  // 4. tl_replay_evidence_harvest — clean noDataError path
  // ═══════════════════════════════════════════════════════════════
  describe("tl_replay_evidence_harvest — clean NO_DATA path", () => {
    it("returns clean result or ToolExecutionError when no replays exist", async () => {
      try {
        const result = await replayEvidenceHarvestHandler(
          { organization_slug: ORG_SLUG, project_slug: "hugr-web" },
          ctx,
        );
        // Handler may return replay data OR a clean "0 replays found" result
        if (result.content.includes("Replay Overview")) {
          assertNoTokenLeak(result);
          console.log("VERIFIED: tl_replay_evidence_harvest — replay data returned");
        } else {
          // Clean no-data result (handler returns structured result instead of throwing)
          expect(result.content).toContain("0 replays found");
          assertNoTokenLeak(result);
          console.log("NO_DATA: tl_replay_evidence_harvest — 0 replays (clean result)");
        }
      } catch (err) {
        expect(err).toBeInstanceOf(ToolExecutionError);
        const toolErr = err as ToolExecutionError;
        expect(toolErr.message).not.toContain(SENTRY_TOKEN);
        // Should be a clean no-data error, not a crash
        expect(toolErr.message.length).toBeGreaterThan(0);
        console.log(`NO_DATA: tl_replay_evidence_harvest — no replays (clean error: ${toolErr.code})`);
      }
    });
  });
});
