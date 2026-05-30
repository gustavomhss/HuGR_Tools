import { z } from "zod";

export const StandardsComplianceReportInput = z.object({
  mode: z.enum(["THRESHOLD_REPORT", "QBR_SUMMARY", "REMEDIATION"]).describe(
    "Output mode: THRESHOLD_REPORT (services below compliance threshold), QBR_SUMMARY (account-wide standard pass rates for quarterly review), or REMEDIATION (failing standards per service grouped by owning team)",
  ),
  resource_type: z.string().max(1024).optional().default("technical_services").describe(
    "PagerDuty resource type to score against standards. Currently 'technical_services' is the supported value per the PagerDuty Standards API.",
  ),
  team_id: z.string().max(1024).optional().describe(
    "Filter report to services owned by a specific team. Provide the PagerDuty team ID. If omitted, all services across the account are included.",
  ),
  min_score_pct: z.number().optional().default(80).describe(
    "Minimum compliance percentage (0–100) below which a service is flagged as non-compliant. Applied during THRESHOLD_REPORT and REMEDIATION mode filtering.",
  ),
}).strict();

export type StandardsComplianceReportParams = z.infer<typeof StandardsComplianceReportInput>;
