import { z } from "zod";

export const ServiceTopologySnapshotInput = z.object({
  mode: z
    .string().max(256)
    .optional()
    .default("FULL_TOPOLOGY")
    .describe(
      "Operational mode controlling output focus: FULL_TOPOLOGY (all data), ORPHAN_AUDIT (orphan detection emphasis), DEPENDENCY_WIRING (wiring context for new service insertion)",
    ),
  team_id: z
    .string().max(1024)
    .optional()
    .describe(
      "Filter business services and technical services to those owned by a specific PagerDuty team ID",
    ),
}).strict();

export type ServiceTopologySnapshotParams = z.infer<typeof ServiceTopologySnapshotInput>;
