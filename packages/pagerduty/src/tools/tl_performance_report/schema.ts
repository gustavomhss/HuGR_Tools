import { z } from "zod";

export const PerformanceReportInput = z.object({
  since: z
    .string()
    .describe("Start of the reporting window in ISO 8601 format (e.g. 2024-01-01T00:00:00Z)"),
  until: z
    .string()
    .describe("End of the reporting window in ISO 8601 format (e.g. 2024-03-31T23:59:59Z)"),
  service_ids: z
    .array(z.string())
    .optional()
    .describe(
      "List of service IDs to restrict the analysis to; if omitted all services are included",
    ),
  team_ids: z
    .array(z.string())
    .optional()
    .describe("List of team IDs to restrict the analysis to; if omitted all teams are included"),
  escalation_policy_id: z
    .string()
    .optional()
    .describe(
      "ID of a specific escalation policy to include in the audit dimension; if omitted the escalation policy section is skipped",
    ),
  aggregate_unit: z
    .string()
    .optional()
    .default("week")
    .describe("Time aggregation window for metric grouping: day, week, or month"),
  limit: z
    .number()
    .optional()
    .default(25)
    .describe(
      "Maximum number of records to return per reporting dimension (services, teams, responders)",
    ),
}).strict();

export type PerformanceReportParams = z.infer<typeof PerformanceReportInput>;
