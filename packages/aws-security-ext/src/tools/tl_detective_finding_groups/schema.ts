import { z } from "zod";
export const DetectiveFindingGroupsInput = z.object({ graph_arn: z.string().max(1024).describe("Behavior graph ARN"), entity_arn: z.string().max(1024).describe("Entity ARN (e.g., IAM role ARN, IP address) to investigate"), limit: z.number().optional().describe("Max indicators (default 30)") });
export type DetectiveFindingGroupsParams = z.infer<typeof DetectiveFindingGroupsInput>;
