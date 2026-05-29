import { z } from "zod";

export const SearchRelevanceDiagnosisInput = z.object({
  account_id: z.string().describe(
    "Cloudflare account ID scoping all AiSearch and VectorizeIndex API calls"
  ),
  instance_id: z.string().describe(
    "AiSearch instance ID to diagnose for search relevance issues"
  ),
  index_name: z.string().describe(
    "VectorizeIndex name associated with the AiSearch instance for embedding similarity analysis"
  ),
  queries: z.array(z.string()).describe(
    "List of failing search query strings to diagnose for retrieval relevance"
  ),
  relevance_threshold: z.number().optional().default(0.7).describe(
    "Minimum similarity score (0 to 1) required for a result to be considered relevant"
  ),
  top_k: z.number().optional().default(10).describe(
    "Number of search results to retrieve per query during AiSearch and VectorizeIndex calls"
  ),
  return_metadata: z.boolean().optional().default(true).describe(
    "Whether to include vector metadata in VectorizeIndex similarity query results"
  ),
}).strict();

export type SearchRelevanceDiagnosisParams = z.infer<typeof SearchRelevanceDiagnosisInput>;
