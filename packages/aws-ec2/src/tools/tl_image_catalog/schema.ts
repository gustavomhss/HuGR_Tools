import { z } from "zod";

export const ImageCatalogInput = z.object({
  image_ids: z.array(z.string().max(100)).optional().describe("Filter by specific AMI IDs"),
  owner: z.string().max(1024).optional().default("self").describe("Image owner: self, amazon, or an AWS account ID (default: self)"),
  limit: z.number().optional().default(50).describe("Max images to return (default: 50)"),
  cursor: z.string().max(1024).optional().describe("Continuation token from a prior truncated call to page beyond 1,000 AMIs"),
});

export type ImageCatalogParams = z.infer<typeof ImageCatalogInput>;
