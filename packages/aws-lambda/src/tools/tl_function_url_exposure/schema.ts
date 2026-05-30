import { z } from "zod";

export const FunctionUrlExposureInput = z.object({
  function_name: z.string().max(256).optional().describe("Check a specific function (omit to scan all)"),
  limit: z.number().optional().default(50).describe("Max functions to scan (default: 50)"),
});

export type FunctionUrlExposureParams = z.infer<typeof FunctionUrlExposureInput>;
