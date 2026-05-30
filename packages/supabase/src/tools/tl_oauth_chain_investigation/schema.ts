import { z } from "zod";

export const OauthChainInvestigationInput = z.object({
  user_id: z.string().max(1024).describe(
    "The UUID of the AuthUser to investigate for OAuth token compromise or unauthorized session activity",
  ),
  authorization_id: z.string().max(1024).optional().describe(
    "OAuth authorization request ID to fetch in-flight or historical authorization details for full chain tracing",
  ),
  client_id: z.string().max(1024).optional().describe(
    "OAuth client ID to filter grant results and focus the investigation on a specific registered application",
  ),
  page: z.number().optional().default(1).describe(
    "Page number for admin user list pagination when performing bulk forensic lookups",
  ),
  per_page: z.number().optional().default(50).describe(
    "Number of results per page for admin user list endpoint queries",
  ),
}).strict();

export type OauthChainInvestigationParams = z.infer<typeof OauthChainInvestigationInput>;
