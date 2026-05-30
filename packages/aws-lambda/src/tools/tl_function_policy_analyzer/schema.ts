import { z } from "zod";

export const FunctionPolicyAnalyzerInput = z.object({
  function_name: z.string().max(256).describe("Lambda function name or ARN"),
  qualifier: z.string().max(1024).optional().describe("Version or alias qualifier"),
});

export type FunctionPolicyAnalyzerParams = z.infer<typeof FunctionPolicyAnalyzerInput>;
