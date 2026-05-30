import { z } from "zod";

export const NetworkInfrastructureAssessmentInput = z.object({
  account_id: z.string().max(1024).describe(
    "Cloudflare account ID used to scope all API requests for tunnel, gateway, and device data",
  ),
  assessment_mode: z.enum(["branch_onboarding", "tunnel_failover"]).describe(
    "Assessment mode: 'branch_onboarding' evaluates infrastructure readiness for a new branch, 'tunnel_failover' analyzes redundancy gaps for a specific tunnel",
  ),
  tunnel_id: z.string().max(1024).nullable().optional().describe(
    "Specific tunnel UUID to analyze for failover assessment; required when assessment_mode is 'tunnel_failover'",
  ),
  branch_location: z.string().max(1024).nullable().optional().describe(
    "Human-readable name or description of the new branch office location being onboarded",
  ),
  ip_ranges: z.array(z.string().max(100)).nullable().optional().describe(
    "List of CIDR notation IP ranges assigned to the new branch office (e.g. ['10.20.0.0/24', '192.168.5.0/24'])",
  ),
}).strict();

export type NetworkInfrastructureAssessmentParams = z.infer<typeof NetworkInfrastructureAssessmentInput>;
