// Internal types for Glue job inventory

export interface GlueJobRow {
  name: string;
  type: string;
  glueVersion: string;
  workerType: string;
  workers: number;
  timeout: number;
  lastRunState: string;
  lastRunDuration: string;
}
