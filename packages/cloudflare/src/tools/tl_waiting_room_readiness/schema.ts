import { z } from "zod";

export const WaitingRoomReadinessInput = z.object({
  zone_id: z.string().describe(
    "Cloudflare Zone ID of the target zone to audit waiting room configuration for",
  ),
  hostname: z.string().describe(
    "Target hostname to match against waiting room host field (e.g., shop.example.com)",
  ),
  path: z.string().describe(
    "Target URL path to match against waiting room path field (e.g., /sale)",
  ),
  event_start_time: z.string().optional().describe(
    "Planned event start time in ISO 8601 format for scheduling conflict detection (e.g., 2024-09-28T17:00:00Z)",
  ),
  event_end_time: z.string().optional().describe(
    "Planned event end time in ISO 8601 format for scheduling conflict detection (e.g., 2024-09-28T22:00:00Z)",
  ),
}).strict();

export type WaitingRoomReadinessParams = z.infer<typeof WaitingRoomReadinessInput>;
