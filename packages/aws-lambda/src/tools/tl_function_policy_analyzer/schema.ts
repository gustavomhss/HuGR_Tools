import { z } from "zod";

export const FunctionPolicyAnalyzerInput = z.object({
  function_name: z.string().describe("Lambda function name or ARN"),
  qualifier: z.string().optional().describe("Version or alias qualifier"),
});

export type FunctionPolicyAnalyzerParams = z.infer<typeof FunctionPolicyAnalyzerInput>;
