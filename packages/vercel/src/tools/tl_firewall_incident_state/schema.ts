import { z } from "zod";

export const FirewallIncidentStateInput = z.object({
  team_id: z
    .string()
    .describe(
      "The Vercel team ID to scope the firewall state check to. Required to target the correct team's WAF and security configuration.",
    ),
  project_id: z
    .string()
    .optional()
    .describe(
      "The Vercel project ID to scope the firewall state check. Firewall endpoints are project-scoped — required by the Vercel API.",
    ),
  mode: z
    .string()
    .optional()
    .describe(
      "Operational mode: 'incident' for DDoS attack activation check, 'normalization' for post-attack cleanup review. If omitted, mode is auto-detected from the current attack mode status (enabled=true → incident, enabled=false → normalization).",
    ),
}).strict();

export type FirewallIncidentStateParams = z.infer<typeof FirewallIncidentStateInput>;
