import { z } from "zod";

export const GlueCrawlerStatusInput = z.object({
  limit: z.number().optional().default(50).describe("Max crawlers to return (default: 50)"),
  name_filter: z.string().max(4096).optional().describe("Filter crawlers by name substring"),
});

export type GlueCrawlerStatusParams = z.infer<typeof GlueCrawlerStatusInput>;
