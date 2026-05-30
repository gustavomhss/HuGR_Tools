import { z } from "zod";

export const ConnectivityInvestigationInput = z.object({
  account_id: z.string().max(1024).describe(
    "Cloudflare account ID to scope the connectivity investigation",
  ),
  investigation_mode: z.enum(["degradation", "disconnection"]).describe(
    "Investigation mode: 'degradation' for latency bottleneck analysis or 'disconnection' for mass disconnect event analysis",
  ),
  time_from: z.string().max(1024).describe(
    "Start of the incident time window in ISO 8601 format (e.g., 2024-01-15T10:00:00Z)",
  ),
  time_to: z.string().max(1024).describe(
    "End of the incident time window in ISO 8601 format (e.g., 2024-01-15T11:00:00Z)",
  ),
  region: z.string().max(256).optional().describe(
    "Affected office location or colo region identifier to narrow the investigation scope (e.g., SFO, LHR)",
  ),
  dex_test_id: z.string().max(1024).optional().describe(
    "Specific DEX test ID to focus the analysis on a single test configuration",
  ),
  tunnel_id: z.string().max(1024).optional().describe(
    "Specific Cloudflare Tunnel ID to narrow tunnel health analysis to a single tunnel",
  ),
}).strict();

export type ConnectivityInvestigationParams = z.infer<typeof ConnectivityInvestigationInput>;
