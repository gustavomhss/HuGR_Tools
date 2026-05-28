// Internal types for load balancer health handler

export interface LoadBalancerHealthResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
