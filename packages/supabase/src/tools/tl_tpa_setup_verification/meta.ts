// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "supabase_tpa_setup_verification" as const,
  description: `Supports setup validation for two types of external auth provider integrations. In Firebase mode, lists existing ThirdPartyAuth integrations to detect duplicate Firebase entries, reads AuthConfig to verify JWT audience and issuer compatibility with Firebase token claims, and after creation retrieves the integration record to confirm all credential fields were stored correctly, then checks audit logs for end-to-end Firebase JWT acceptance. In custom OIDC mode, lists existing CustomOAuthProviders for naming conflicts, reads AuthConfig OAuth settings to confirm the new provider will surface to users, and after registration retrieves the provider record and checks audit logs for a successful OIDC callback flow.`,
};
