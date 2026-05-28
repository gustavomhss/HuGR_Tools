import { z } from "zod";

export const SsmParameterExplorerInput = z.object({
  path_prefix: z.string().optional().describe("Parameter path prefix (e.g., /prod/)"),
});

export type SsmParameterExplorerParams = z.infer<typeof SsmParameterExplorerInput>;
