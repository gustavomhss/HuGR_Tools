import { z } from "zod";

export const WorkflowExecutionTriageInput = z.object({
  state_machine_arn: z.string().describe("State machine ARN"),
});

export type WorkflowExecutionTriageParams = z.infer<typeof WorkflowExecutionTriageInput>;
