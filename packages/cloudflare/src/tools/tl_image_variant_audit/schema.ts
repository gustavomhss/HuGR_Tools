import { z } from "zod";

export const ImageVariantAuditInput = z.object({
  account_id: z.string().max(1024).describe(
    "Cloudflare account identifier used to scope all Images API requests"
  ),
  proposed_variant_names: z.array(z.string().max(100)).describe(
    "List of proposed variant name strings from the design request to validate for naming conflicts against the existing variant inventory"
  ),
  proposed_dimensions: z
    .array(
      z.object({
        name: z.string().max(256),
        width: z.number(),
        height: z.number(),
        fit: z.string().max(1024),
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
