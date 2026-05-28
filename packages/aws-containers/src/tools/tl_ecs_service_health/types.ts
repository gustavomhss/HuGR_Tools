// Internal types for ECS service health
export interface ServiceHealthRow {
  name: string;
  status: string;
  desired: number;
  running: number;
  pending: number;
  launchType: string;
  taskDefinition: string;
}
