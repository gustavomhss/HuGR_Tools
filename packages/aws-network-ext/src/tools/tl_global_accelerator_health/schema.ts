import { z } from "zod";

export const GlobalAcceleratorHealthInput = z.object({
  accelerator_arn: z.string().max(1024).optional().describe("Specific Global Accelerator ARN to inspect (optional, lists all if omitted)"),
});

export type GlobalAcceleratorHealthParams = z.infer<typeof GlobalAcceleratorHealthInput>;
