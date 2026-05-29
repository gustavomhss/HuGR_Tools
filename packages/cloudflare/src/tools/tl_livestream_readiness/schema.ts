import { z } from "zod";

export const LivestreamReadinessInput = z.object({
  account_id: z.string().describe(
    "Cloudflare account ID that scopes all RealtimeKit API calls for app, preset, webhook, and livestream retrieval",
  ),
  app_id: z.string().optional().describe(
    "ID of a specific RealtimeKit app to use for the event; if omitted the tool auto-selects from the first available app returned by the apps list",
  ),
  event_type: z.string().optional().describe(
    "Type of livestream event such as product_launch, webinar, or all_hands; annotates the readiness document for context",
  ),
  audience_size: z.number().optional().describe(
    "Expected concurrent viewer count used to score presets for capacity adequacy and inform the recommendation",
  ),
  quality_requirements: z.string().optional().describe(
    "Target resolution and bitrate specification such as 1080p_5mbps; matched against available presets to identify the closest fit",
  ),
  rtmp_destinations: z.array(z.string()).optional().describe(
    "External platform RTMP endpoint URLs for simultaneous streaming output; included in the coordination checklist for AV team configuration",
  ),
}).strict();

export type LivestreamReadinessParams = z.infer<typeof LivestreamReadinessInput>;
