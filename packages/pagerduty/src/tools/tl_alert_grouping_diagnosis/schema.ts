import { z } from "zod";

export const AlertGroupingDiagnosisInput = z.object({
  service_name: z
    .string().max(256)
    .describe(
      "Name or keyword of the PagerDuty service experiencing the alert storm, used to search and locate the service",
    ),
  service_id: z
    .string().max(1024)
    .optional()
    .describe(
      "Exact PagerDuty service ID; if provided, the service name search (c1) is bypassed and this ID is used directly for the GET_ONE call",
    ),
}).strict();

export type AlertGroupingDiagnosisParams = z.infer<typeof AlertGroupingDiagnosisInput>;
