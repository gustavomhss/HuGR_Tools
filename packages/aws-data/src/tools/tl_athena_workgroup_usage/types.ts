// Internal types for Athena workgroup usage

export interface WorkgroupRow {
  name: string;
  state: string;
  engine: string;
  outputLocation: string;
  bytesScannedLimit: string;
  enforceConfig: boolean;
}
