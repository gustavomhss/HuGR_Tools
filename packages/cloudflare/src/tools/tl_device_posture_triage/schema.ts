import { z } from "zod";

export const DevicePostureTriageInput = z.object({
  account_id: z.string().max(1024).describe(
    "Cloudflare account ID scoping all API calls for this posture triage",
  ),
  rule_id: z.string().max(1024).describe(
    "Posture rule identifier from the triggered alert; used to fetch rule configuration and identify affected devices",
  ),
  device_ids: z.array(z.string().max(100)).optional().describe(
    "Optional list of specific device IDs to focus triage on; if omitted all enrolled devices are scanned for the posture failure",
  ),
  os_version_filter: z.string().max(4096).optional().describe(
    "Optional OS version prefix to narrow the device list to devices running a specific OS version (e.g. '14.' for macOS Sonoma)",
  ),
}).strict();

export type DevicePostureTriageParams = z.infer<typeof DevicePostureTriageInput>;
