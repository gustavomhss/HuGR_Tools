import { z } from "zod";
export const DiscoveredResourcesInput = z.object({ resource_type: z.string().max(1024).optional().describe("Filter by resource type"), limit: z.number().optional().describe("Max resource types to show (default 50)") });
export type DiscoveredResourcesParams = z.infer<typeof DiscoveredResourcesInput>;
