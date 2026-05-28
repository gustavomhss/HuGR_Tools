import { z } from "zod";

export const DbParameterGroupsInput = z.object({
  group_name: z.string().optional().describe("Specific parameter group name (omit for all)"),
});

export type DbParameterGroupsParams = z.infer<typeof DbParameterGroupsInput>;
