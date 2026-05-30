import { z } from "zod";
export const SecurityHubInsightExplorerInput = z.object({ insight_arn: z.string().max(1024).optional().describe("Specific insight ARN to explore") });
export type SecurityHubInsightExplorerParams = z.infer<typeof SecurityHubInsightExplorerInput>;
