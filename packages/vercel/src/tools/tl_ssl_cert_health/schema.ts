import { z } from "zod";

export const SslCertHealthInput = z.object({
  mode: z.enum(["incident", "compliance"]).describe(
    "Execution mode: 'incident' for single-domain urgent diagnosis, 'compliance' for full-fleet batch audit",
  ),
  domain_name: z.string().max(256).optional().describe(
    "Fully-qualified domain name to inspect — required when mode=incident",
  ),
  team_id: z.string().max(1024).optional().describe(
    "Vercel team ID to scope domain and certificate queries to a specific team",
  ),
  expiry_threshold_days: z.number().optional().default(30).describe(
    "Number of days before expiry to flag a certificate as WARNING status (compliance mode)",
  ),
  cursor: z.string().optional().describe(
    "Pagination cursor — opaque token from a prior truncated response's pagination.nextCursor",
  ),
}).strict();

export type SslCertHealthParams = z.infer<typeof SslCertHealthInput>;
