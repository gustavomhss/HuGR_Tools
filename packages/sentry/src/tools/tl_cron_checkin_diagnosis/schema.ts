import { z } from "zod";

export const CronCheckinDiagnosisInput = z.object({
  organization_slug: z
    .string()
    .describe("Sentry organization slug used to scope all API calls for this monitor lookup"),
  monitor_slug: z
    .string()
    .describe("Slug or ID of the cron monitor to diagnose for missed or failed check-ins"),
  environment: z
    .string()
    .nullable()
    .optional()
    .default(null)
    .describe("Filter check-in history by a specific environment name such as production or staging"),
  limit: z
    .number()
    .optional()
    .default(10)
    .describe("Maximum number of recent check-in records to retrieve for status pattern analysis"),
}).strict();

export type CronCheckinDiagnosisParams = z.infer<typeof CronCheckinDiagnosisInput>;
