import { z } from "zod";
import { projectRefSchema } from "../../schemas/common.js";

export const OidcProviderMigrationInput = z.object({
  custom_provider_identifier: z.string().max(1024).describe(
    "The identifier (slug or name) of the existing CustomOAuthProvider OIDC workaround to migrate. Used to locate and retrieve the full OIDC configuration blueprint.",
  ),
  project_ref: projectRefSchema.describe(
    "The Supabase project reference ID (short alphanumeric string) that uniquely identifies the project whose SSO providers will be checked for domain conflicts.",
  ),
  customer_domain: z.string().max(1024).describe(
    "Enterprise customer domain (e.g., 'acme.com') used for SSO provider domain conflict detection and to verify the new native SsoProvider is mapped to the correct domain.",
  ),
  new_sso_provider_id: z.string().max(1024).nullable().default(null).describe(
    "UUID of the newly created native SsoProvider to verify after the human creation step. When provided, triggers c4 (SsoProvider GET_ONE) to confirm all OIDC settings match the original CustomOAuthProvider blueprint. Omit during pre-migration assessment.",
  ),
}).strict();

export type OidcProviderMigrationParams = z.infer<typeof OidcProviderMigrationInput>;
