import { z } from "zod";

export const ExtensionHealthDiagnosisInput = z.object({
  service_id: z
    .string().max(1024)
    .describe(
      "The PagerDuty service ID whose extensions should be scanned for health issues",
    ),
  extension_name: z
    .string().max(256)
    .optional()
    .describe(
      "Name fragment to narrow down which extension to diagnose (e.g. 'Slack', 'Jira'). Case-insensitive substring match.",
    ),
}).strict();

export type ExtensionHealthDiagnosisParams = z.infer<typeof ExtensionHealthDiagnosisInput>;
