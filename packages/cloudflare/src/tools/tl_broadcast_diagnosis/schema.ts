import { z } from "zod";

export const BroadcastDiagnosisInput = z.object({
  account_id: z.string().max(1024).describe(
    "Cloudflare account ID that owns the live input and Stream resources"
  ),
  live_input_identifier: z.string().max(1024).describe(
    "Unique identifier of the live input to diagnose, obtained from a webhook alert or broadcast monitoring system"
  ),
}).strict();

export type BroadcastDiagnosisParams = z.infer<typeof BroadcastDiagnosisInput>;
