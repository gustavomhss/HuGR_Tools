import { z } from "zod";

export const ListDashboardsInput = z.object({
  dashboard_name_prefix: z.string().max(1024).optional().describe("Filter dashboards by name prefix"),
  limit: z.number().optional().default(50).describe("Max dashboards to return (default: 50)"),
});

export type ListDashboardsParams = z.infer<typeof ListDashboardsInput>;
