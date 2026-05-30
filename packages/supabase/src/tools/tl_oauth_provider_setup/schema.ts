import { z } from "zod";

export const OauthProviderSetupInput = z.object({
  ref: z.string().max(256).describe(
    "Supabase project ref (short alphanumeric identifier, e.g., 'abcdefghij') used to scope the AuthConfig read to the correct project.",
  ),
  provider_name: z.string().max(256).describe(
    "OAuth provider name to enable or verify in lowercase (e.g., 'github', 'google', 'facebook'). Maps to the AuthConfig field pattern external_{provider_name}_enabled. Must match Supabase provider key convention exactly.",
  ),
  phase: z.string().max(256).optional().default("snapshot").describe(
    "Execution phase controlling which API calls run. 'snapshot' (default) reads pre-change AuthConfig and OAuthClient state for conflict audit and naming reference. 'verify' re-reads both entities post-change to confirm the provider is live, the new client is registered, and no previously-enabled providers were inadvertently disabled.",
  ),
  redirect_uris: z.array(z.string().max(100)).optional().describe(
    "List of expected redirect URI strings for the new OAuthClient (e.g., ['https://app.example.com/auth/callback']). Used in verify phase to confirm the new client is registered with the correct redirect_uris. If omitted, new client lookup falls back to name matching against provider_name.",
  ),
  pre_enabled_providers: z.array(z.string().max(100)).optional().describe(
    "List of provider name strings that were enabled in the pre-change AuthConfig snapshot (e.g., ['google', 'facebook']). Pass the provider names from a prior snapshot phase call to enable regression detection in verify phase — confirms none of these providers were inadvertently disabled by the change.",
  ),
}).strict();

export type OauthProviderSetupParams = z.infer<typeof OauthProviderSetupInput>;
