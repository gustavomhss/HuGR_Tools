import { z } from "zod";

export const SandboxGovernanceReporterInput = z.object({
  team_id: z.string().max(1024).describe("Vercel team ID to scope sandbox governance reporting to the correct team account"),
  project_id: z.string().max(1024).optional().describe("Vercel project ID to scope sandbox listing — required by the Vercel API to list sandboxes"),
  mode: z.string().max(256).describe("Governance mode: 'cost_analysis' for monthly sandbox usage review grouped by template, or 'compliance_audit' for template catalog governance cross-reference"),
  template_id: z.string().max(1024).optional().describe("Filter sandboxes to only those matching this specific template ID for focused analysis"),
  limit: z.number().optional().default(100).describe("Maximum number of sandboxes to retrieve per pagination page request"),
  status_filter: z.string().max(4096).optional().default("all").describe("Filter sandboxes by status value: 'running', 'stopped', 'error', or 'all' to include all statuses"),
}).strict();

export type SandboxGovernanceReporterParams = z.infer<typeof SandboxGovernanceReporterInput>;
