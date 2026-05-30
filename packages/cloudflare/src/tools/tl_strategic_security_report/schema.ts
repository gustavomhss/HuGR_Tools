import { z } from "zod";

export const StrategicSecurityReportInput = z.object({
  account_id: z.string().max(1024).describe(
    "Cloudflare account ID scoping all security data retrieval across attack surface and threat intelligence endpoints",
  ),
  report_mode: z.enum(["attack_surface", "intel_portfolio"]).describe(
    "Report type: 'attack_surface' for CISO attack surface briefing correlating issues with campaigns, or 'intel_portfolio' for quarterly PIR alignment review",
  ),
  industry_sector: z.string().max(1024).optional().describe(
    "Target industry sector for filtering threat events by relevance (e.g. 'Financial Services', 'Healthcare', 'Technology')",
  ),
  severity_filter: z.string().max(4096).optional().default("high").describe(
    "Minimum severity level to include in attack surface issues: 'critical', 'high', 'medium', or 'low'",
  ),
  days_back: z.number().optional().default(30).describe(
    "Number of days of threat event history to include in the landscape analysis window",
  ),
  max_issues: z.number().optional().default(50).describe(
    "Maximum number of attack surface issues to retrieve per page for the report (1–100)",
  ),
  rfi_status_filter: z.string().max(4096).optional().describe(
    "Filter RFI/PIR portfolio by request status for intel_portfolio mode (e.g. 'open', 'accepted', 'completed')",
  ),
}).strict();

export type StrategicSecurityReportParams = z.infer<typeof StrategicSecurityReportInput>;
