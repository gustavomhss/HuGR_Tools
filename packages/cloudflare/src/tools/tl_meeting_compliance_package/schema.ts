import { z } from "zod";

export const MeetingCompliancePackageInput = z.object({
  account_id: z.string().max(1024).describe(
    "Cloudflare account ID that owns the RealtimeKit application",
  ),
  app_id: z.string().max(1024).describe(
    "RealtimeKit application ID that hosted the meeting session",
  ),
  session_id: z.string().max(1024).describe(
    "Session identifier for the meeting to assemble the compliance package for, from the event calendar or scheduling system",
  ),
}).strict();

export type MeetingCompliancePackageParams = z.infer<typeof MeetingCompliancePackageInput>;
