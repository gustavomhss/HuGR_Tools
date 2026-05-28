import { z } from "zod";

export const SfnExecutionTimelineInput = z.object({
  state_machine_arn: z.string().describe("State machine ARN"),
});

export type SfnExecutionTimelineParams = z.infer<typeof SfnExecutionTimelineInput>;
