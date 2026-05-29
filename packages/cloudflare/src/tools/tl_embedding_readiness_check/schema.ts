import { z } from "zod";

export const EmbeddingReadinessCheckInput = z.object({
  account_id: z.string().describe(
    "Cloudflare account ID scoping all API calls for this embedding pipeline check"
  ),
  index_name: z.string().describe(
    "Name of the Vectorize index to verify readiness for — used to fetch stats and run similarity queries"
  ),
  task_type: z.string().optional().default("Text Embeddings").describe(
    "Workers AI task type used to filter compatible embedding models (e.g., 'Text Embeddings')"
  ),
  test_query_vector: z.array(z.number()).nullable().optional().default(null).describe(
    "Float vector to run as a test similarity query against the index for retrieval quality validation; omit to skip similarity validation"
  ),
  top_k: z.number().optional().default(3).describe(
    "Number of nearest-neighbor results to return when running the test similarity query"
  ),
}).strict();

export type EmbeddingReadinessCheckParams = z.infer<typeof EmbeddingReadinessCheckInput>;
