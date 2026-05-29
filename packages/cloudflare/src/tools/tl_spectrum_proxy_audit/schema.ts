import { z } from "zod";

export const SpectrumProxyAuditInput = z.object({
  zone_id: z.string().describe(
    "Cloudflare Zone ID of the zone to audit for Spectrum application provisioning readiness"
  ),
  target_ports: z.array(z.number()).describe(
    "List of TCP/UDP port numbers intended for the new Spectrum application, used to detect conflicts against existing apps"
  ),
  protocol: z.string().describe(
    "Protocol type for the new Spectrum application: 'tcp' or 'udp'"
  ),
  reference_app_id: z.string().optional().describe(
    "ID of an existing Spectrum app to use as reference configuration template. If omitted, the first app in the zone list is used automatically."
  ),
}).strict();

export type SpectrumProxyAuditParams = z.infer<typeof SpectrumProxyAuditInput>;
