import { z } from "zod";

export const TenantHostnameReadinessInput = z.object({
  zone_id: z.string().max(1024).describe(
    "The Cloudflare Zone ID of the SaaS provider zone where tenant custom hostnames are provisioned"
  ),
  hostname: z.string().max(256).describe(
    "The tenant's custom hostname to check for conflicts and SSL provisioning readiness (e.g. tenant1.customer.com)"
  ),
}).strict();

export type TenantHostnameReadinessParams = z.infer<typeof TenantHostnameReadinessInput>;
