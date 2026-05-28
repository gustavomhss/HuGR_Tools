import { z } from "zod";

export const AvailabilityZoneMapInput = z.object({
  zone_names: z.array(z.string()).optional().describe("Filter by specific AZ names"),
});

export type AvailabilityZoneMapParams = z.infer<typeof AvailabilityZoneMapInput>;
