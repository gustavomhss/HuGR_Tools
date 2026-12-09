import { z } from "zod";

export const SecurityGroupAuditInput = z.object({
  group_ids: z.array(z.string().regex(/^sg-[0-9a-f]{8,17}$/, "expected sg-…")).max(200).optional().describe("Audit only these security groups"),
  vpc_id: z.string().regex(/^vpc-[0-9a-f]{8,17}$/, "expected vpc-…").optional().describe("Audit security groups in this VPC (enables stale-reference check)"),
  limit: z.number().int().min(1).max(5_000).optional().default(1_000).describe("Max security groups analyzed (default 1000)"),
  cursor: z.string().max(1024).optional().describe("NextToken from a prior truncated call"),
  include_flow_logs: z.boolean().optional().default(true).describe("Join VPC Flow Logs (CloudWatch Logs Insights) to see whether open ports receive public traffic"),
  flow_log_lookback_hours: z.number().int().min(1).max(168).optional().default(24).describe("Flow-log window (default 24h)"),
  include_egress: z.boolean().optional().default(false).describe("Also score egress rules (default false: allow-all egress is AWS default)"),
  permissive_threshold: z.number().min(1).max(100).optional().default(35).describe("Intrinsic rule score (source breadth × port sensitivity, 0-100) at which a rule counts as overly permissive"),
  extra_sensitive_ports: z.array(z.number().int().min(0).max(65_535)).max(100).optional().describe("Additional ports to treat as sensitive"),
});

export type SecurityGroupAuditParams = z.input<typeof SecurityGroupAuditInput>;
export type SecurityGroupAuditResolved = z.output<typeof SecurityGroupAuditInput>;
