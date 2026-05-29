import { z } from "zod";

export const ImageVariantAuditInput = z.object({
  account_id: z.string().describe(
    "Cloudflare account identifier used to scope all Images API requests"
  ),
  proposed_variant_names: z.array(z.string()).describe(
    "List of proposed variant name strings from the design request to validate for naming conflicts against the existing variant inventory"
  ),
  proposed_dimensions: z
    .array(
      z.object({
        name: z.string(),
        width: z.number(),
        height: z.number(),
        fit: z.string(),
      })
    )
    .nullable()
    .optional()
    .default(null)
    .describe(
      "Array of dimension specification objects for each proposed variant, each with fields: name (string), width (number), height (number), fit (string: scale-down|contain|cover|crop|pad)"
    ),
}).strict();

export type ImageVariantAuditParams = z.infer<typeof ImageVariantAuditInput>;
