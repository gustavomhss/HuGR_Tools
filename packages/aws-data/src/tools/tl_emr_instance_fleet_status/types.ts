// Internal types for EMR instance fleet status

export interface FleetRow {
  fleetId: string;
  fleetType: string;
  state: string;
  targetOnDemand: number;
  targetSpot: number;
  provisionedOnDemand: number;
  provisionedSpot: number;
  instanceTypes: string;
}
