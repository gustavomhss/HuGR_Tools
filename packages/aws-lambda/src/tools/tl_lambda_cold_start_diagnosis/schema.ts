import { z } from "zod";

export const LambdaColdStartDiagnosisInput = z.object({
  runtime_filter: z.string().max(4096).optional().describe("Filter by runtime (e.g., python3.12, nodejs20.x)"),
  limit: z.number().optional().default(50).describe("Max functions to analyze (default: 50)"),
});

export type LambdaColdStartDiagnosisParams = z.infer<typeof LambdaColdStartDiagnosisInput>;
