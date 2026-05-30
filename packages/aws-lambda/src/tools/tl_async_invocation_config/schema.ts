import { z } from "zod";

export const AsyncInvocationConfigInput = z.object({
  function_name: z.string().max(256).optional().describe("Check a specific function"),
  limit: z.number().optional().default(50).describe("Max functions to check (default: 50)"),
});

export type AsyncInvocationConfigParams = z.infer<typeof AsyncInvocationConfigInput>;
