import { z } from "zod";

export const AlarmTriageInput = z.object({
  alarm_name_prefix: z.string().max(1024).optional().describe("Filter by alarm name prefix"),
  hours: z.number().optional().default(6).describe("Lookback hours for metric data (default: 6)"),
  limit: z.number().optional().default(20).describe("Max alarms to triage (default: 20)"),
});

export type AlarmTriageParams = z.infer<typeof AlarmTriageInput>;
