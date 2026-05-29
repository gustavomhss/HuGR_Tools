import { z } from "zod";

export const RagDeploymentMonitorInput = z.object({
  account_id: z.string().describe(
    "Cloudflare account ID that owns the AiSearch instances to monitor"
  ),
  instance_identifier: z.string().describe(
    "Name or ID of the AiSearch instance to monitor and validate"
  ),
  test_query: z.string().optional().default(
    "What are the key topics covered in this knowledge base?"
  ).describe(
    "Sample search query to execute for quality validation of the RAG deployment retrieval"
  ),
  max_jobs: z.number().optional().default(10).describe(
    "Maximum number of recent indexing jobs to retrieve and display in the report"
  ),
}).strict();

export type RagDeploymentMonitorParams = z.infer<typeof RagDeploymentMonitorInput>;
