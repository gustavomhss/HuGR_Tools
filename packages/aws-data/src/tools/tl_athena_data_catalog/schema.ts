import { z } from "zod";

export const AthenaDataCatalogInput = z.object({
  limit: z.number().optional().default(50).describe("Max catalogs to return (default: 50)"),
});

export type AthenaDataCatalogParams = z.infer<typeof AthenaDataCatalogInput>;
