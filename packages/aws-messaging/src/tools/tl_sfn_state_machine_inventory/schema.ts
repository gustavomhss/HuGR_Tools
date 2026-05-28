import { z } from "zod";

export const SfnStateMachineInventoryInput = z.object({
  max_results: z.number().optional().describe("Max state machines to return (default: 50)"),
});

export type SfnStateMachineInventoryParams = z.infer<typeof SfnStateMachineInventoryInput>;
