import { z } from "zod";
export const DetectiveGraphInvestigationInput = z.object({ graph_arn: z.string().max(1024).optional().describe("Specific behavior graph ARN to inspect (default: lists all graphs)") });
export type DetectiveGraphInvestigationParams = z.infer<typeof DetectiveGraphInvestigationInput>;
