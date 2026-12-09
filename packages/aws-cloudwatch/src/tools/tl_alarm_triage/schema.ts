import { z } from "zod";
import { CorrelateInput } from "@hugr-datadog/shared/incident/protocol";

export const AlarmTriageInput = z.object({
  alarm_name_prefix: z.string().max(1024).optional().describe("Filter by alarm name prefix"),
  hours: z.number().optional().default(6).describe("Lookback hours for metric data (default: 6)"),
  limit: z.number().optional().default(20).describe("Max alarms to triage (default: 20)"),
  correlate: CorrelateInput.optional().describe(
    "Optional cross-system join: Cloudflare zone/host and Datadog service/env for the workload behind these alarms, plus $ rates for impact. Requires CF-API-TOKEN / DD-API-KEY + DD-APPLICATION-KEY headers.",
  ),
});

export type AlarmTriageParams = z.infer<typeof AlarmTriageInput>;
