import { z } from "zod";

export const StackDriftDetectionInput = z.object({
  stack_name: z.string().max(256).describe("CloudFormation stack name or ID to check for drift"),
});

export type StackDriftDetectionParams = z.infer<typeof StackDriftDetectionInput>;
