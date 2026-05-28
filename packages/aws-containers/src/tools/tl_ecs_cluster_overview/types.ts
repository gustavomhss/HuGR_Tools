// Internal types for ECS cluster overview
export interface ClusterRow {
  name: string;
  status: string;
  services: number;
  tasks: number;
  instances: number;
  capacityProviders: string;
}
