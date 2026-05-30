import { z } from "zod";

export const DlpComplianceMappingInput = z.object({
  account_id: z.string().max(1024).describe(
    "Cloudflare account ID scoping all DLP profile, entry, and gateway rule queries"
  ),
  data_category: z.string().max(1024).describe(
    "Regulatory data category to protect (e.g. 'PCI', 'HIPAA PHI', 'GDPR', 'financial records') — used as a keyword filter to identify relevant profiles and entries across the DLP configuration"
  ),
  profile_id: z.string().max(1024).optional().describe(
    "Specific DLP profile ID to retrieve full entry-level detail for targeted coverage assessment; if omitted the first profile returned by the LIST call is used for enrichment"
  ),
  compliance_deadline: z.string().max(1024).optional().describe(
    "Compliance deadline date in ISO 8601 format (e.g. '2025-06-30') — surfaced in the output context line for planning purposes only, not sent to any API"
  ),
}).strict();

export type DlpComplianceMappingParams = z.infer<typeof DlpComplianceMappingInput>;
