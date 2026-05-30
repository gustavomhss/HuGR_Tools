import { z } from "zod";

export const FunctionConfigInspectorInput = z.object({
  function_name: z.string().max(256).describe("Lambda function name or ARN"),
  qualifier: z.string().max(1024).optional().describe("Version or alias to inspect"),
});

export type FunctionConfigInspectorParams = z.infer<typeof FunctionConfigInspectorInput>;
