// Tool metadata — name, description, schemas, permissions, env, protocol fields.
import { z } from "zod";
import { hugrEnvelopeSchema } from "@hugr-datadog/shared/protocol";
import { PolicyOverprivilegeScanInput } from "./schema.js";

const finding = z.object({ type: z.string(), severity: z.enum(["critical", "high", "medium", "low"]), weight: z.number(), detail: z.string(), sid: z.string().nullable(), stmt: z.number(), actions: z.array(z.string()), conditioned: z.boolean() });
export const IamScanFindingsSchema = z.object({
  policies: z.array(z.object({
    id: z.string(), name: z.string(), kind: z.enum(["managed", "inline"]), weight: z.number(), severity: z.enum(["critical", "high", "medium", "low"]), findings: z.array(finding),
    principals: z.object({ users: z.number(), roles: z.number(), groups: z.number(), arns: z.array(z.string()) }), reachable_services: z.array(z.string()),
    blast_radius_usd: z.number(), expected_annual_loss_usd: z.number(), wildcard_since: z.string().nullable(),
    access_advisor: z.object({ granted: z.number(), used: z.array(z.string()), unused: z.array(z.string()), unused_count: z.number(), status: z.enum(["ok", "failed"]) }).nullable(),
  })),
  cross_policy_escalations: z.array(z.object({ principal: z.string(), paths: z.array(z.string()), via_policies: z.array(z.string()) })),
  scanned: z.object({ managed: z.number(), inline: z.number(), principals_inline_scanned: z.number() }),
});

export const meta = {
  name: "aws_iam_policy_overprivilege_scan" as const,
  description: `Composite IAM over-privilege scan (HuGR protocol). Parses customer-managed (default) and inline user/role policies, detects Action "*", Resource "*", service:* and partial wildcards, NotAction/NotResource and 22 privilege-escalation paths (incl. iam:PassRole combos and escalations that only emerge when a principal's policies are combined), joins attached principals (ListEntitiesForPolicy) and IAM Access Advisor last-accessed data, and returns "N policies with wildcards, blast radius $X" from a documented, configurable cost model, with risk score, onset (policy version CreateDate), memory deltas and ranked fixes with exact commands. Degrades gracefully. Read-only.`,
  inputSchema: PolicyOverprivilegeScanInput,
  outputSchema: hugrEnvelopeSchema(IamScanFindingsSchema),
  requiredPermissions: ["iam:ListPolicies", "iam:GetPolicyVersion", "iam:ListEntitiesForPolicy"],
  optionalPermissions: ["iam:ListRoles", "iam:ListUsers", "iam:ListRolePolicies", "iam:GetRolePolicy", "iam:ListUserPolicies", "iam:GetUserPolicy", "iam:GetAccountSummary", "iam:GenerateServiceLastAccessedDetails", "iam:GetServiceLastAccessedDetails"],
  requiredHeaders: ["AWS-ACCESS-KEY-ID", "AWS-SECRET-ACCESS-KEY", "AWS-REGION"],
  optionalHeaders: ["AWS-SESSION-TOKEN"],
  envVars: {
    HUGR_MEMORY_KV: "optional KV binding for cross-run memory (default: in-process store)",
    HUGR_IAM_AA_POLL_MS: "optional Access Advisor poll interval, default 2000",
    HUGR_AWS_RETRY_ATTEMPTS: "optional, default 3",
    HUGR_AWS_RETRY_BASE_MS: "optional, default 250",
  },
  protocol: { version: "hugr/1", fields: ["decision", "onset", "join", "memory", "impact", "next_actions", "degraded", "skill"], joinKeys: ["PolicyArn (policy ↔ version ↔ entities)", "RoleName/UserName (principal ↔ inline)", "ServiceNamespace (grants ↔ Access Advisor)"] },
  skillPath: "SKILL.md",
  dagPath: "DAG.md",
};
