import { z } from "zod";

export const DomainRegistrarOpsInput = z.object({
  domain: z.string().max(1024).describe(
    "The fully qualified domain name to investigate (e.g., 'example.com'). Used as path parameter in availability and price lookups.",
  ),
  team_id: z.string().max(1024).optional().describe(
    "Vercel team ID to scope registrar operations to a specific team. Omit to use personal account.",
  ),
  mode: z.enum(["acquisition", "transfer"]).optional().default("acquisition").describe(
    "Workflow mode: 'acquisition' for new domain purchase readiness check, or 'transfer' for domain transfer initiation context.",
  ),
  limit: z.number().optional().default(50).describe(
    "Maximum number of registrar portfolio domains to return in the portfolio listing section.",
  ),
  cursor: z.string().optional().describe(
    "Pagination cursor — opaque token from a prior truncated response's pagination.nextCursor",
  ),
}).strict();

export type DomainRegistrarOpsParams = z.infer<typeof DomainRegistrarOpsInput>;
