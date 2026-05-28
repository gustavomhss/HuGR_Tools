// Internal types for stack resource audit handler

export interface ResourceRow {
  logicalId: string;
  physicalId: string;
  type: string;
  status: string;
  lastUpdated: string;
  driftStatus: string;
}
