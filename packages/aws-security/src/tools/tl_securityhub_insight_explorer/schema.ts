import { z } from "zod";
export const SecurityHubInsightExplorerInput = z.object({ insight_arn: z.string().optional().describe("Specific insight ARN to explore") });
export type SecurityHubInsightExplorerParams = z.infer<typeof SecurityHubInsightExplorerInput>;
