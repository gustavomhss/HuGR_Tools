import { z } from "zod";

export const EbsVolumeHealthInput = z.object({
  volume_ids: z.array(z.string().max(100)).optional().describe("Filter by specific volume IDs"),
  state_filter: z.string().max(4096).optional().describe("Filter by state: available, in-use, creating, deleting, error"),
  limit: z.number().optional().default(50).describe("Max volumes to return (default: 50)"),
  cursor: z.string().max(1024).optional().describe("Continuation token from a prior truncated call to page beyond 5,000 volumes"),
});

export type EbsVolumeHealthParams = z.infer<typeof EbsVolumeHealthInput>;
