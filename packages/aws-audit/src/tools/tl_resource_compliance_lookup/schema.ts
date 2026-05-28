import { z } from "zod";
export const ResourceComplianceLookupInput = z.object({ resource_id: z.string().describe("AWS resource ID"), resource_type: z.string().describe("AWS resource type (e.g., AWS::EC2::Instance)") });
export type ResourceComplianceLookupParams = z.infer<typeof ResourceComplianceLookupInput>;
