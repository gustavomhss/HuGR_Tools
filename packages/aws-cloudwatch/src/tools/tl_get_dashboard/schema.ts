import { z } from "zod";

export const GetDashboardInput = z.object({
  dashboard_name: z.string().max(256).describe("Dashboard name to retrieve"),
});

export type GetDashboardParams = z.infer<typeof GetDashboardInput>;
