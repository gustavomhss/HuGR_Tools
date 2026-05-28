import { z } from "zod";

export const TrailEventSelectorsInput = z.object({
  trail_name: z.string().describe("CloudTrail trail name or ARN"),
});

export type TrailEventSelectorsParams = z.infer<typeof TrailEventSelectorsInput>;
