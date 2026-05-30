import { z } from "zod";

export const FunctionHealthSnapshotInput = z.object({
  function_name: z.string().max(256).describe("Lambda function name or ARN"),
});

export type FunctionHealthSnapshotParams = z.infer<typeof FunctionHealthSnapshotInput>;
