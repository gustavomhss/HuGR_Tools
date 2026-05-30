import { z } from "zod";

export const DetectorHealthCheckInput = z.object({
  organization_slug: z
    .string().max(1024)
    .describe("The Sentry organization slug used to scope all detector and project API calls"),
  detector_id: z
    .string().max(1024)
    .describe("The ID of the specific detector to inspect for health and firing scope assessment"),
  environment: z
    .string().max(256)
    .optional()
    .describe(
      "Filter the organization-wide detector list by a specific environment name to narrow the scope comparison",
    ),
}).strict();

export type DetectorHealthCheckParams = z.infer<typeof DetectorHealthCheckInput>;
