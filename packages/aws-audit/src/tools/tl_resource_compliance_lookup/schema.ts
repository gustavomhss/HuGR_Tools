import { z } from "zod";
export const ResourceComplianceLookupInput = z.object({ resource_id: z.string().max(1024).describe("AWS resource ID"), resource_type: z.string().max(1024).describe("AWS resource type (e.g., AWS::EC2::Instance)") });
export type ResourceComplianceLookupParams = z.infer<typeof ResourceComplianceLookupInput>;
