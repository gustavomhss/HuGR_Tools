import { z } from "zod";

export const VectorIndexAuditInput = z.object({
  account_id: z.string().max(1024).describe(
    "Cloudflare account ID scoping all VectorizeIndex and AiSearch resources to audit",
  ),
  deprecated_dimension_threshold: z
    .number()
    .nullable()
    .optional()
    .default(null)
    .describe(
      "Dimension count at or below which an index is flagged as using a deprecated embedding model configuration",
    ),
}).strict();

export type VectorIndexAuditParams = z.infer<typeof VectorIndexAuditInput>;
