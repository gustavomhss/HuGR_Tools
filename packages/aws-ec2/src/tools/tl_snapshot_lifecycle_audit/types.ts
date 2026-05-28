export interface SnapshotRow {
  id: string;
  volumeId: string;
  state: string;
  sizeGB: number;
  encrypted: boolean;
  startTime: string;
  description: string;
}
