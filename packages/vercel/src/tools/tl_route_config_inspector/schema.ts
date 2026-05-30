import { z } from "zod";

export const RouteConfigInspectorInput = z.object({
  project_id: z
    .string().max(1024)
    .describe("The Vercel project ID or name whose route configuration should be inspected"),
  route_id: z
    .string().max(1024)
    .optional()
    .describe("Specific route ID to retrieve full detail for drill-down inspection of a single rule"),
  team_id: z
    .string().max(1024)
    .optional()
    .describe("Team ID or slug to scope the request to a specific Vercel team"),
}).strict();

export type RouteConfigInspectorParams = z.infer<typeof RouteConfigInspectorInput>;
