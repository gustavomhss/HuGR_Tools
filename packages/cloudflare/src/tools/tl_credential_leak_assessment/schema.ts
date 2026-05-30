import { z } from "zod";

export const CredentialLeakAssessmentInput = z.object({
  zone_id: z.string().max(1024).describe(
    "The Cloudflare zone identifier for the zone to assess for credential leaks",
  ),
  endpoint_path: z.string().max(1024).optional().describe(
    "The authentication endpoint path to filter detections and locate matching token validation and rate limit rules (e.g. /api/v1/auth/login)",
  ),
  page: z.number().optional().default(1).describe(
    "Page number for paginated results when retrieving leaked credential detections",
  ),
  per_page: z.number().optional().default(20).describe(
    "Number of leaked credential detection records to return per page (max 50)",
  ),
}).strict();

export type CredentialLeakAssessmentParams = z.infer<typeof CredentialLeakAssessmentInput>;
