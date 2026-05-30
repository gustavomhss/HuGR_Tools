import { z } from "zod";

export const SecurityPostureAuditInput = z.object({
  account_id: z.string().max(1024).describe(
    "Cloudflare account identifier for which to perform the security audit across all zones"
  ),
  audit_type: z.string().max(1024).describe(
    "Type of security audit to perform: 'tls_certificates' for SSL/TLS certificate review with expiration tracking, or 'waf_coverage' for WAF policy coverage assessment"
  ),
  expiry_window_days: z.number().optional().default(30).describe(
    "Number of days ahead to flag certificates nearing expiration for TLS certificate audits"
  ),
  zone_name_filter: z.string().max(4096).optional().describe(
    "Filter zones by name pattern to target specific zone categories such as payment-processing zones for PCI-DSS scope"
  ),
  per_page: z.number().optional().default(50).describe(
    "Number of zones to retrieve per pagination page when listing account zones"
  ),
}).strict();

export type SecurityPostureAuditParams = z.infer<typeof SecurityPostureAuditInput>;
