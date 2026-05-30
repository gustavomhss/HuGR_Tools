import { z } from "zod";

export const SsmParameterExplorerInput = z.object({
  path_prefix: z.string().max(1024).optional().describe("Parameter path prefix (e.g., /prod/)"),
});

export type SsmParameterExplorerParams = z.infer<typeof SsmParameterExplorerInput>;
