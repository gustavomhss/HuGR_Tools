import { z } from "zod";
export const ModelCatalogInput = z.object({
  provider_filter: z.string().max(4096).optional().describe("Filter by provider (e.g., amazon, anthropic, meta)"),
  output_modality: z.string().max(1024).optional().describe("Filter by output modality (e.g., TEXT, IMAGE, EMBEDDING)"),
});
export type ModelCatalogParams = z.infer<typeof ModelCatalogInput>;
