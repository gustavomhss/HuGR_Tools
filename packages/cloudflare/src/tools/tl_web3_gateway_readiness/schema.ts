import { z } from "zod";

export const Web3GatewayReadinessInput = z.object({
  zone_id: z.string().max(1024).describe(
    "Cloudflare zone identifier for the domain where the Web3 IPFS gateway hostname will be configured"
  ),
  hostname: z.string().max(256).describe(
    "Target Web3 gateway subdomain hostname to assess readiness for (e.g. ipfs.example.com)"
  ),
}).strict();

export type Web3GatewayReadinessParams = z.infer<typeof Web3GatewayReadinessInput>;
