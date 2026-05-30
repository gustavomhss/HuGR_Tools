import { z } from "zod";

export const EnrollmentInvestigationInput = z.object({
  account_id: z.string().max(1024).describe(
    "Cloudflare account ID that owns the WARP device fleet under investigation",
  ),
  registration_id: z.string().max(1024).optional().describe(
    "Specific device registration ID to fetch full enrollment details for, used to drill into a single suspicious enrollment",
  ),
  enrollment_since: z.string().max(1024).optional().describe(
    "ISO 8601 datetime marking the start of the enrollment window to investigate (e.g. 2026-03-15T00:00:00Z)",
  ),
  enrollment_until: z.string().max(1024).optional().describe(
    "ISO 8601 datetime marking the end of the enrollment window to investigate (e.g. 2026-03-16T00:00:00Z)",
  ),
  source_ip: z.string().max(1024).optional().describe(
    "Source IP address or CIDR prefix used to filter audit log entries by actor IP for enrollment tracing",
  ),
}).strict();

export type EnrollmentInvestigationParams = z.infer<typeof EnrollmentInvestigationInput>;
