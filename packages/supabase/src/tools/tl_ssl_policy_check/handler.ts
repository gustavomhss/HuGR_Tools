import type { ToolContext } from "@hugr/kernel/tool";
import type { ToolResult } from "../../types/index.js";
import type { SupabaseProvider } from "../../adapter/client.js";
import { SslPolicyCheckInput } from "./schema.js";
import type { SslPolicyCheckParams, SslEnforcementResponse, ComplianceState } from "./types.js";
import { enforceTokenBudget, getTokenBudget } from "../../adapter/supabase-output.js";
import { noDataError } from "../../adapter/supabase-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchSslEnforcement(
  ctx: ToolContext<SupabaseProvider>,
  params: { project_ref: string },
): Promise<SslEnforcementResponse> {
  return ctx.provider.supabase.get<SslEnforcementResponse>(
    `/v1/projects/${params.project_ref}/ssl-enforcement`,
  );
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeComplianceState(enforced: boolean): ComplianceState {
  if (enforced) {
    return {
      mode: "mandatory",
      status: "COMPLIANT",
      label: "Mandatory (SSL required)",
    };
  }
  return {
    mode: "optional",
    status: "NON_COMPLIANT",
    label: "Optional (plaintext permitted)",
  };
}

// ─── Handler ─────────────────────────────────────────────────────

export const sslPolicyCheckHandler= async (rawParams: Record<string, unknown>, ctx: ToolContext<SupabaseProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as SslPolicyCheckParams;

  // ── Step 1: Fetch data ──────────────────────────────────────
  const response = await fetchSslEnforcement(ctx, params);

  if (!response) {
    throw noDataError("SslEnforcement", `project ${params.project_ref}`);
  }

  // ── Step 2: Transform ───────────────────────────────────────
  // t1: EXTRACT — default enforced to false if absent or null
  const warnings: string[] = [];
  let enforced: boolean;

  if (response.enforced === undefined || response.enforced === null) {
    enforced = false;
    warnings.push(
      "enforced field absent in API response; defaulting to false (NON_COMPLIANT)",
    );
  } else {
    enforced = response.enforced;
  }

  // t2: COMPUTE — derive complianceState
  const complianceState = computeComplianceState(enforced);

  // ── Step 3: Format output ───────────────────────────────────
  const budget = getTokenBudget("concise", ctx.env);
  const contextLine = `SSL enforcement policy for project ${params.project_ref} — ${complianceState.status}`;

  const kvSection = [
    "SSL Enforcement Policy",
    `Mode:     ${complianceState.mode}`,
    `Status:   ${complianceState.status}`,
    `Label:    ${complianceState.label}`,
    `Enforced: ${String(enforced)}`,
  ].join("\n");

  const content = `${contextLine}\n\n${kvSection}`;

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, 1, 1, 0,
  );

  // ── Step 4: Hints ───────────────────────────────────────────
  const hints: string[] = [
    "enforced: true — all database connections require SSL/TLS; plaintext connections are rejected at the network layer.",
    "enforced: false — SSL connections are accepted but plaintext connections are also permitted; this state is non-compliant with standard SOC 2 encryption-in-transit requirements.",
    `To remediate non-compliant state, apply mandatory enforcement via PUT /v1/projects/${params.project_ref}/ssl-enforcement with enforced: true, then re-invoke this tool to capture the post-remediation evidence snapshot.`,
  ];

  if (complianceState.status === "NON_COMPLIANT") {
    hints.push(
      `SSL enforcement is NOT mandatory — project ${params.project_ref} is non-compliant. Plaintext database connections are currently permitted. Apply mandatory enforcement before closing any open compliance findings.`,
    );
  }

  if (complianceState.status === "COMPLIANT") {
    hints.push(
      `SSL enforcement is mandatory — project ${params.project_ref} is compliant. This snapshot is suitable as a post-remediation evidence artifact for compliance ticket closure.`,
    );
  }

  for (const w of warnings) {
    hints.push(w);
  }

  // ── Step 5: Return ─────────────────────────────────────────
  return { content: trimmed, hints, pagination };
};

void SslPolicyCheckInput;
