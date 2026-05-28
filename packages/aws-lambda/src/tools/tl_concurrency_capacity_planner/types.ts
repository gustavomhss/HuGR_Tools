// Internal types for concurrency capacity planner
export interface ConcurrencyBudget {
  totalLimit: number;
  unreserved: number;
  totalReserved: number;
  totalProvisioned: number;
}
