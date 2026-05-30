import { z } from "zod";

export const ClientSideThreatAnalysisInput = z.object({
  zone_id: z.string().max(1024).describe(
    "The Cloudflare zone identifier (zone tag) for the zone where the suspicious script was detected",
  ),
  script_url: z.string().max(2048).describe(
    "The URL or CDN domain of the suspicious script from the PageShield alert, used to identify the script in the detected scripts list",
  ),
  page_url: z.string().max(2048).optional().describe(
    "Specific page URL where the suspicious script was detected, used to narrow script search results to pages handling sensitive data",
  ),
  status: z.string().max(256).optional().default("active").describe(
    "Script status filter for the scripts list — active means detected in last 7 days, infrequent means not recently detected",
  ),
}).strict();

export type ClientSideThreatAnalysisParams = z.infer<typeof ClientSideThreatAnalysisInput>;
