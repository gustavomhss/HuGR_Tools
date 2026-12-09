// Tool metadata — name, description, schemas, permissions, env, protocol fields.
import { z } from "zod";
import { hugrEnvelopeSchema } from "@hugr-datadog/shared/protocol";
import { SecurityGroupAuditInput } from "./schema.js";

const traffic = z.object({ observed: z.boolean().nullable(), hits: z.number(), distinct_sources: z.number(), first_seen: z.string().nullable() });
export const SgAuditFindingsSchema = z.object({
  rules: z.array(z.object({
    key: z.string(), group_id: z.string(), group_name: z.string(), vpc_id: z.string().nullable(), direction: z.enum(["ingress", "egress"]), protocol: z.string(),
    from_port: z.number().nullable(), to_port: z.number().nullable(), source: z.string(), source_class: z.string(), port_class: z.string(), sensitive_ports: z.array(z.number()),
    intrinsic: z.number(), risk: z.number(), residual_risk: z.number(), severity: z.enum(["critical", "high", "medium", "low"]), permissive: z.boolean(),
    exposure: z.enum(["public_attached", "private_attached", "unattached"]), public_enis: z.array(z.string()), traffic, fix: z.string(),
  })),
  security_groups: z.array(z.object({ group_id: z.string(), group_name: z.string(), vpc_id: z.string().nullable(), owner_id: z.string().nullable(), is_default: z.boolean(), attached_enis: z.number(), public_enis: z.number(), instances: z.array(z.string()), unused: z.boolean(), rules: z.number(), max_risk: z.number() })),
  unused_groups: z.array(z.string()),
  cross_references: z.array(z.object({ from_group: z.string(), to_group: z.string(), to_account: z.string().nullable(), peering: z.string().nullable(), cross_account: z.boolean(), stale: z.boolean() })),
  flow_logs: z.object({ coverage: z.enum(["full", "partial", "none", "skipped"]), log_groups: z.array(z.string()), eni_rows: z.number() }),
});

export const meta = {
  name: "aws_ec2_security_group_audit" as const,
  description: `Composite security group audit (HuGR protocol). Scores every ingress rule by source breadth × port sensitivity × real exposure (ENI attachment + public IP from DescribeNetworkInterfaces) × observed traffic (VPC Flow Logs via Logs Insights, optional), detects all-traffic / wide-range / sensitive-port rules, unused groups and cross-account/stale SG references, and returns "N rules overly permissive, residual risk X" with an account risk score, residual risk after the ranked fixes, onset, memory deltas, impact and exact revoke/authorize commands. Degrades gracefully. Read-only.`,
  inputSchema: SecurityGroupAuditInput,
  outputSchema: hugrEnvelopeSchema(SgAuditFindingsSchema),
  requiredPermissions: ["ec2:DescribeSecurityGroups", "ec2:DescribeNetworkInterfaces"],
  optionalPermissions: ["ec2:DescribeStaleSecurityGroups", "ec2:DescribeFlowLogs", "logs:StartQuery", "logs:GetQueryResults"],
  requiredHeaders: ["AWS-ACCESS-KEY-ID", "AWS-SECRET-ACCESS-KEY", "AWS-REGION"],
  optionalHeaders: ["AWS-SESSION-TOKEN"],
  envVars: {
    HUGR_MEMORY_KV: "optional KV binding for cross-run memory (default: in-process store)",
    HUGR_FLOWLOG_POLL_MS: "optional Logs Insights poll interval, default 1000",
    HUGR_AWS_RETRY_ATTEMPTS: "optional, default 3",
    HUGR_AWS_RETRY_BASE_MS: "optional, default 250",
  },
  protocol: { version: "hugr/1", fields: ["decision", "onset", "join", "memory", "impact", "next_actions", "degraded", "skill"], joinKeys: ["GroupId ∈ ENI.Groups", "NetworkInterfaceId = flow-log interfaceId", "UserIdGroupPairs.GroupId"] },
  skillPath: "SKILL.md",
  dagPath: "DAG.md",
};
