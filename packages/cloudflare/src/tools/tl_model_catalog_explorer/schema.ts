import { z } from "zod";

export const ModelCatalogExplorerInput = z.object({
  account_id: z.string().max(1024).describe(
    "Cloudflare account ID scoping all Workers AI API requests",
  ),
  task_type: z.string().max(1024).optional().describe(
    "Filter models by task name (e.g., 'Text Generation', 'Text Embeddings')",
  ),
  search: z.string().max(4096).optional().describe(
    "Free-text search term to filter models by name or description keyword",
  ),
  author: z.string().max(1024).optional().describe(
    "Filter models by author or vendor name (e.g., 'meta', 'mistral', 'baai')",
  ),
  hide_experimental: z.boolean().optional().default(false).describe(
    "When true, exclude experimental and beta models from the catalog results",
  ),
  per_page: z.number().optional().default(50).describe(
    "Number of models to return per page for paginated model search results",
  ),
  page: z.number().optional().default(1).describe(
    "Page number for paginating through model search results starting at 1",
  ),
}).strict();

export type ModelCatalogExplorerParams = z.infer<typeof ModelCatalogExplorerInput>;
