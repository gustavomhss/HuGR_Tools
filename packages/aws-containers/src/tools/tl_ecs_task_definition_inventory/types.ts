// Internal types for ECS task definition inventory
export interface TaskDefRow {
  family: string;
  revision: number;
  cpu: string;
  memory: string;
  networkMode: string;
  compatibility: string;
  containerCount: number;
}
