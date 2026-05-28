import { z } from "zod";

export const AliasTrafficAnalyzerInput = z.object({
  function_name: z.string().describe("Lambda function name or ARN"),
});

export type AliasTrafficAnalyzerParams = z.infer<typeof AliasTrafficAnalyzerInput>;
