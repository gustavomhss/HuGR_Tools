import { z } from "zod";

export const AccessArchitectureLandscapeInput = z.object({
  account_id: z.string().describe(
    "Cloudflare account ID whose Zero Trust access configuration landscape will be assembled"
  ),
  filter_domain: z.string().optional().describe(
    "Substring to filter applications by domain — useful for scoping to a specific application during onboarding review"
  ),
  filter_idp_name: z.string().optional().describe(
    "Identity provider name substring to filter applications that reference a specific IdP — useful for migration impact analysis"
  ),
  include_zones: z.boolean().optional().default(true).describe(
    "Whether to fetch zone data to enrich zone-scoped applications with zone names — adds one extra API call"
  ),
}).strict();

export type AccessArchitectureLandscapeParams = z.infer<typeof AccessArchitectureLandscapeInput>;
