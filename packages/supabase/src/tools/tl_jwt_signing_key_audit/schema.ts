import { z } from "zod";
import { projectRefSchema } from "../../schemas/common.js";

export const JwtSigningKeyAuditInput = z.object({
  project_ref: projectRefSchema.describe(
    "The Supabase project reference ID (short alphanumeric string) that uniquely identifies the project whose JWT signing keys will be audited.",
  ),
  rotation_mode: z.enum(["planned", "emergency"]).describe(
    "The rotation scenario driving this audit. Use 'planned' for quarterly scheduled rotation compliance checks, or 'emergency' for incident response when a key may be compromised.",
  ),
  key_id: z.string().max(1024).optional().describe(
    "The UUID of a specific signing key to inspect in detail via GET_ONE. If omitted, the tool lists all keys but does not fetch enriched individual key details.",
  ),
  max_key_age_days: z.number().optional().default(90).describe(
    "Maximum allowed age in days for a signing key before it is considered non-compliant with the rotation policy. Defaults to 90 days per standard quarterly rotation policy.",
  ),
  compromise_window_start: z.string().max(1024).optional().describe(
    "ISO 8601 timestamp marking the start of the suspected key compromise window. Used in emergency mode to scope the audit log forensics query.",
  ),
  compromise_window_end: z.string().max(1024).optional().describe(
    "ISO 8601 timestamp marking the end of the suspected key compromise window. Defaults to current invocation time if omitted during emergency mode.",
  ),
}).strict();

export type JwtSigningKeyAuditParams = z.infer<typeof JwtSigningKeyAuditInput>;
