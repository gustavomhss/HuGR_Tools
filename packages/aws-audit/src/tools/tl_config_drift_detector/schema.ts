import { z } from "zod";
export const ConfigDriftDetectorInput = z.object({ resource_type: z.string().optional().describe("Filter by resource type (e.g., AWS::EC2::SecurityGroup)") });
export type ConfigDriftDetectorParams = z.infer<typeof ConfigDriftDetectorInput>;
