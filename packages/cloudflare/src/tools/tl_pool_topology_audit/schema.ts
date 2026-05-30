import { z } from "zod";

export const PoolTopologyAuditInput = z.object({
  zone_id: z.string().max(1024).describe(
    "The Cloudflare Zone ID scoping all load balancer and health check queries for this audit",
  ),
  load_balancer_id: z.string().max(1024).describe(
    "The ID of the specific load balancer to audit for pre-deployment readiness verification",
  ),
  pool_name_prefix: z.string().max(1024).nullish().describe(
    "Name prefix to check for load balancer naming conflicts in the zone before deploying a new origin pool",
  ),
}).strict();

export type PoolTopologyAuditParams = z.infer<typeof PoolTopologyAuditInput>;
