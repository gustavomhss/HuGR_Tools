import { z } from "zod";

export const DomainPortfolioAuditInput = z.object({
  account_id: z.string().max(1024).describe(
    "Cloudflare account ID scoping the registrar domain inventory and zone cross-reference",
  ),
  audit_mode: z.enum(["transfer", "renewal"]).describe(
    "Operating mode for the audit: 'transfer' for tracking in-progress domain transfers against a deadline, or 'renewal' for quarterly renewal audit with expiration risk and orphan detection",
  ),
  domain_names: z.array(z.string().max(100)).optional().describe(
    "Explicit list of domain names to focus the audit on; if omitted all domains in the account are included. Primarily used in transfer mode to scope a bulk transfer batch.",
  ),
  expiration_threshold_days: z.number().optional().default(30).describe(
    "Number of days before expiry to flag a domain as at-risk in renewal mode. Domains expiring within this window receive a risk flag in the report.",
  ),
}).strict();

export type DomainPortfolioAuditParams = z.infer<typeof DomainPortfolioAuditInput>;
