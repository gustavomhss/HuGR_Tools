import { z } from "zod";

export const AuthComplianceSweepInput = z.object({
  ref: z.string().max(256).describe(
    "Supabase project reference ID used to scope all auth configuration API calls",
  ),
  audit_mode: z.enum(["quarterly", "soc2"]).describe(
    "Audit mode to run: 'quarterly' for full config inventory sweep or 'soc2' for audit log export package",
  ),
  rotation_max_age_days: z.number().optional().default(90).describe(
    "Maximum allowed age in days for signing keys before flagging as overdue for rotation",
  ),
  audit_log_start_date: z.string().max(1024).nullable().optional().default(null).describe(
    "ISO 8601 start date for SOC 2 audit log date window (e.g. 2025-01-01T00:00:00Z), used to filter events programmatically since the API has no server-side date filter",
  ),
  audit_log_end_date: z.string().max(1024).nullable().optional().default(null).describe(
    "ISO 8601 end date for SOC 2 audit log date window (e.g. 2025-03-31T23:59:59Z), used to filter events programmatically since the API has no server-side date filter",
  ),
  audit_log_page_size: z.number().optional().default(100).describe(
    "Number of audit log events to fetch per page during SOC 2 pagination sweep",
  ),
}).strict();

export type AuthComplianceSweepParams = z.infer<typeof AuthComplianceSweepInput>;
