import { z } from "zod";
export const ThreatDetectionDashboardInput = z.object({});
export type ThreatDetectionDashboardParams = z.infer<typeof ThreatDetectionDashboardInput>;
