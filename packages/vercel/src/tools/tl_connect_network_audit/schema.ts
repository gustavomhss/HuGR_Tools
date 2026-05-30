import { z } from "zod";

export const ConnectNetworkAuditInput = z.object({
  team_id: z.string().max(1024).describe("The Vercel team ID to scope the network security audit to"),
  stale_threshold_days: z
    .number()
    .optional()
    .default(90)
    .describe(
      "Number of days since network creation after which a network with no linked projects is classified as orphaned instead of stale",
    ),
}).strict();

export type ConnectNetworkAuditParams = z.infer<typeof ConnectNetworkAuditInput>;
