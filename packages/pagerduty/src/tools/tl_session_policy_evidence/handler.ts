import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { SessionPolicyEvidenceInput } from "./schema.js";
import type { SessionPolicyEvidenceParams } from "./types.js";
import type { SessionConfigurationResponse, EvidenceArtifact } from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/pagerduty-output.js";
import { noDataError } from "../../adapter/pagerduty-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchSessionConfiguration(
  ctx: ToolContext<PagerDutyClient>,
): Promise<SessionConfigurationResponse> {
  return ctx.provider.get<SessionConfigurationResponse>("/session_configurations", {});
}

// ─── Compute helpers ─────────────────────────────────────────────

function computePolicyRows(artifact: EvidenceArtifact): Record<string, string>[] {
  return [
    {
      "Setting": "session_timeout_minutes",
      "Value": `${artifact.session_timeout_minutes} minutes`,
      "SOC 2 Relevance": "CC6.1 — Session timeout controls idle session termination",
    },
    {
      "Setting": "require_https",
      "Value": artifact.require_https ? "Yes" : "No",
      "SOC 2 Relevance": "CC6.7 — Encryption in transit via HTTPS enforcement",
    },
    {
      "Setting": "require_mfa",
      "Value": artifact.require_mfa ? "Yes" : "No",
      "SOC 2 Relevance": "CC6.1 — Multi-factor authentication for user sessions",
    },
    {
      "Setting": "mobile_app_session_timeout",
      "Value": `${artifact.mobile_app_session_timeout} minutes`,
      "SOC 2 Relevance": "CC6.1 — Mobile session timeout control",
    },
  ];
}

// ─── Handler ─────────────────────────────────────────────────────

export const sessionPolicyEvidenceHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<PagerDutyClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as SessionPolicyEvidenceParams;
  void params;

  // ── Step 1: Fetch data ──────────────────────────────────────
  const response = await fetchSessionConfiguration(ctx);
  const sessionConfig = response.session_configuration;

  if (!sessionConfig) {
    throw noDataError("SessionConfiguration", "session policy evidence");
  }

  // ── Step 2: Transform ───────────────────────────────────────
  // t2: Enrich with audit metadata
  const evidenceArtifact: EvidenceArtifact = {
    ...sessionConfig,
    captured_at: new Date().toISOString(),
    evidence_source: "GET /session_configurations",
    entity_type: "SessionConfiguration",
  };

  // t3: Compute policyRows
  const policyRows = computePolicyRows(evidenceArtifact);

  // ── Step 3: Format output ───────────────────────────────────
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = policyRows.length;
  const shown = policyRows.slice(0, maxResults);

  const headers = ["Setting", "Value", "SOC 2 Relevance"];
  const contextLine = `Session policy evidence captured at ${evidenceArtifact.captured_at} for account ${evidenceArtifact.account_subdomain}`;

  const tableSection = `## Session Policy Settings\n\n${formatCSV(headers, shown)}`;
  const metadataLines = [
    `## Audit Evidence Metadata`,
    `captured_at: ${evidenceArtifact.captured_at}`,
    `evidence_source: ${evidenceArtifact.evidence_source}`,
    `entity_type: ${evidenceArtifact.entity_type}`,
    `account_subdomain: ${evidenceArtifact.account_subdomain}`,
    `created_at: ${evidenceArtifact.created_at}`,
    `updated_at: ${evidenceArtifact.updated_at}`,
  ].join("\n");

  const content = `${contextLine}\n\n${tableSection}\n\n${metadataLines}`;

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, total, shown.length, 0,
  );

  // ── Step 4: Hints ───────────────────────────────────────────
  const hints: string[] = [
    "GET /session_configurations is an account-level singleton endpoint — no ID or pagination parameter is required.",
    "All timestamps are ISO 8601 UTC format (e.g., 2024-01-15T00:00:00Z).",
    "session_timeout_minutes defines how long a web session remains active before requiring re-authentication.",
  ];

  if (evidenceArtifact.require_mfa === false) {
    hints.push("MFA enforcement is disabled. This is a common SOC 2 CC6.1 control gap — document the compensating control if applicable.");
  }
  if (evidenceArtifact.require_https === false) {
    hints.push("HTTPS enforcement is disabled. SOC 2 CC6.7 requires encrypted transport for data in transit — flag for immediate remediation.");
  }
  if (evidenceArtifact.session_timeout_minutes > 1440) {
    hints.push(`Session timeout exceeds 24 hours (${evidenceArtifact.session_timeout_minutes} minutes). SOC 2 CC6.1 recommends session limits of 24 hours or less for interactive users.`);
  }

  return { content: trimmed, hints, pagination };
};

void SessionPolicyEvidenceInput;
