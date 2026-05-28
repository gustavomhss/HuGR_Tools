// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "supabase_sso_provider_status" as const,
  description: `Serves two SSO provider workflows for enterprise customers: in onboarding mode, checks for domain conflicts across existing SsoProviders, verifies the new provider record after creation, and retrieves the SAML service provider metadata endpoint to provide the SP metadata XML to the customer's IT administrator. In triage mode, identifies the failing provider by domain, retrieves its full configuration to inspect the stored SAML certificate, corroborates with audit log failure evidence, and confirms the updated certificate is reflected in the provider record after the fix.`,
};
