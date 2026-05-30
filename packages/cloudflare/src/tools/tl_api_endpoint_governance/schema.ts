import { z } from "zod";

export const ApiEndpointGovernanceInput = z.object({
  zone_id: z.string().max(1024).describe(
    "Cloudflare zone identifier for which to run the API governance assessment",
  ),
  governance_mode: z.string().max(1024).optional().default("shadow_api").describe(
    "Governance workflow mode: 'shadow_api' for shadow API classification review or 'schema_enforcement' for schema validation rollout planning",
  ),
  schema_id: z.string().max(1024).optional().describe(
    "Identifier of the user-uploaded OpenAPI schema to retrieve for schema enforcement rollout planning; required when governance_mode is 'schema_enforcement'",
  ),
}).strict();

export type ApiEndpointGovernanceParams = z.infer<typeof ApiEndpointGovernanceInput>;
