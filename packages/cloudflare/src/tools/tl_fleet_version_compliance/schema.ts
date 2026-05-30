import { z } from "zod";

export const FleetVersionComplianceInput = z.object({
  account_id: z.string().max(1024).describe(
    "Cloudflare account identifier scoping all Zero Trust API calls for this tenant",
  ),
  min_version: z.string().max(1024).describe(
    "Minimum required WARP client version for compliance (e.g., 2024.1.0) — devices below this version are flagged non-compliant",
  ),
  enforcement_deadline: z.string().max(1024).optional().describe(
    "ISO 8601 date by which all devices must reach the minimum version (e.g., 2024-03-31) — included verbatim in the enforcement plan output section",
  ),
  os_filter: z.string().max(4096).optional().describe(
    "Restrict compliance assessment to a single operating system (windows, macos, linux, ios, android). When set, only devices whose os_distro_name matches this value are counted",
  ),
}).strict();

export type FleetVersionComplianceParams = z.infer<typeof FleetVersionComplianceInput>;
