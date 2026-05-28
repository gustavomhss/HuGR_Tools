import { z } from "zod";
export const FirewallManagerPolicyAuditInput = z.object({ policy_id: z.string().optional().describe("Specific policy ID to inspect (default: lists all policies)"), limit: z.number().optional().describe("Max policies to return (default 25)") });
export type FirewallManagerPolicyAuditParams = z.infer<typeof FirewallManagerPolicyAuditInput>;
