// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "supabase_jwt_rotation_scope" as const,
  description: `Assesses the blast radius of a JWT signing key rotation by checking PostgREST JWT configuration, edge functions with JWT verification enabled, and JWT-related secrets in a project. Helps data encryption engineers determine which services will be affected before rotating keys.`,
};
