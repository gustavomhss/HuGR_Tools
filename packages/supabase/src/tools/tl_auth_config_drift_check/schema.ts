import { z } from "zod";
import { projectRefSchema } from "../../schemas/common.js";

export const AuthConfigDriftCheckInput = z.object({
  project_ref: projectRefSchema.describe(
    "The Supabase project reference string (e.g., 'abcdefghijklmnop') used to scope the AuthConfig retrieval endpoint. Found in the project URL or Supabase dashboard settings.",
  ),
  deploy_start: z.string().max(1024).describe(
    "ISO 8601 timestamp marking the start of the deploy window (e.g., '2024-03-18T10:00:00Z'). Used to scope the audit log query to events that occurred during or after the deploy began.",
  ),
  deploy_end: z.string().max(1024).optional().describe(
    "ISO 8601 timestamp marking the end of the deploy window (e.g., '2024-03-18T10:30:00Z'). When omitted, defaults to the current timestamp so all events from deploy_start onward are included.",
  ),
  per_page: z.number().optional().default(50).describe(
    "Maximum number of audit log entries to retrieve from the admin audit endpoint in one call. Increase for high-traffic projects or long deploy windows to ensure full event coverage within the window.",
  ),
}).strict();

export type AuthConfigDriftCheckParams = z.infer<typeof AuthConfigDriftCheckInput>;
