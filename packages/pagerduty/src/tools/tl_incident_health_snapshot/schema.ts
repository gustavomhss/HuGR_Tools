import { z } from "zod";

export const IncidentHealthSnapshotInput = z.object({
  dashboard_id: z
    .string().max(1024)
    .describe("ID of the StatusDashboard to query for real-time service health and impact data"),
  mode: z
    .string().max(256)
    .optional()
    .default("BLAST_RADIUS")
    .describe(
      "Analysis mode: BLAST_RADIUS for assessing incident impact scope, RECOVERY_VERIFICATION for post-mitigation health check",
    ),
  limit: z
    .number()
    .optional()
    .default(25)
    .describe(
      "Maximum number of service impact records to retrieve from the status dashboard service_impacts endpoint",
    ),
}).strict();

export type IncidentHealthSnapshotParams = z.infer<typeof IncidentHealthSnapshotInput>;
