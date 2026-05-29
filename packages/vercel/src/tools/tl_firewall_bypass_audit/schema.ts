import { z } from "zod";

export const FirewallBypassAuditInput = z.object({
  team_id: z
    .string()
    .describe(
      "The Vercel team ID to scope the firewall bypass audit. All firewall resources are team-scoped.",
    ),
  project_id: z
    .string()
    .optional()
    .describe(
      "The Vercel project ID to scope the firewall bypass audit. Firewall endpoints are project-scoped — required by the Vercel API.",
    ),
  limit: z
    .number()
    .optional()
    .describe(
      "Maximum number of bypass entries to retrieve from the firewall bypass list endpoint.",
    ),
  rule_action_filter: z
    .string()
    .optional()
    .describe(
      "Filter active blocking rules by action type when cross-referencing bypass entries (e.g., 'block', 'deny'). Defaults to all blocking-type actions.",
    ),
}).strict();

export type FirewallBypassAuditParams = z.infer<typeof FirewallBypassAuditInput>;
