// Internal types for ECS capacity audit
export interface CapacityInstanceRow {
  instanceId: string;
  ec2Id: string;
  status: string;
  cpuRegistered: number;
  cpuRemaining: number;
  memRegistered: number;
  memRemaining: number;
  runningTasks: number;
  agentConnected: boolean;
}
