import { z } from "zod";

export const CloudOnrampDiscoveryInput = z.object({
  account_id: z
    .string().max(1024)
    .describe("Cloudflare account ID scoping all Magic Cloud API requests"),
  cloud_provider_type: z
    .string().max(1024)
    .describe(
      "Target cloud provider type for integration planning (e.g., AWS, GCP, Azure)",
    ),
  region: z
    .string().max(256)
    .optional()
    .describe(
      "Target cloud region to filter discovered VPC resources (e.g., eu-west-1, us-east-1)",
    ),
  provider_id: z
    .string().max(1024)
    .optional()
    .describe(
      "Specific provider ID for setup requirements lookup; auto-resolved from providers list if omitted",
    ),
}).strict();

export type CloudOnrampDiscoveryParams = z.infer<typeof CloudOnrampDiscoveryInput>;
