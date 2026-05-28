import { z } from "zod";

export const FunctionConfigInspectorInput = z.object({
  function_name: z.string().describe("Lambda function name or ARN"),
  qualifier: z.string().optional().describe("Version or alias to inspect"),
});

export type FunctionConfigInspectorParams = z.infer<typeof FunctionConfigInspectorInput>;
