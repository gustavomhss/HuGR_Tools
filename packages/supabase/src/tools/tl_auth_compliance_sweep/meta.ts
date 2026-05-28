// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "supabase_auth_compliance_sweep" as const,
  description: `Collects structured compliance evidence across all auth configuration entities. In quarterly audit mode, reads AuthConfig for MFA enforcement and security baseline, SigningKey inventory for rotation policy compliance, OAuthClient registry for orphaned client detection, and SsoProvider inventory for business owner verification. In SOC 2 export mode, captures an AuthConfig point-in-time snapshot, documents the SigningKey inventory as rotation evidence, and systematically paginates through 90 days of auth audit logs from AuthSettings to build a complete evidence package.`,
};
