// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "supabase_oidc_provider_migration" as const,
  description: `Supports the migration of an enterprise customer from a CustomOAuthProvider OIDC workaround to the native SsoProvider OIDC integration. Lists and retrieves the existing CustomOAuthProvider to extract the complete OIDC configuration blueprint, then checks all existing SsoProviders for domain conflicts before the new native provider is created. After creation, retrieves the new SsoProvider to verify all OIDC settings match the original workaround exactly before the parallel validation window begins.`,
};
