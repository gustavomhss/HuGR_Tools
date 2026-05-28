// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "supabase_oauth_provider_setup" as const,
  description: `Inspects the current AuthConfig to surface all enabled OAuth providers and any pre-existing partial configuration for the requested provider, then audits the registered OAuthClient inventory for conflicts and naming conventions. After the engineer performs the configuration, re-reads both entities to verify the provider is live and the new client is correctly registered before the launch deadline.`,
};
