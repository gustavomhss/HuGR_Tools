// Internal types for DB instance list
export interface InstanceRow {
  identifier: string;
  engine: string;
  engineVersion: string;
  instanceClass: string;
  status: string;
  multiAZ: boolean;
  storage: number;
  endpoint: string;
}
