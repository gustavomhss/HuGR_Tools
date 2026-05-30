import { z } from "zod";

export const CredentialRotationAuditInput = z.object({
  account_id: z.string().max(1024).describe(
    "Cloudflare account ID used to scope all API requests for build tokens, secrets stores, and Pages projects"
  ),
  credential_name: z.string().max(256).describe(
    "Name or identifier of the credential or deploy token to audit across all build configurations, secret stores, and Pages projects"
  ),
  include_pages: z.boolean().optional().default(true).describe(
    "Whether to include Pages projects in the dependency scan. Set to false to limit the scan to build tokens and secrets stores only."
  ),
}).strict();

export type CredentialRotationAuditParams = z.infer<typeof CredentialRotationAuditInput>;
