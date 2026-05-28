// Internal types for replication status
export interface ReplicationSummary {
  sourceFileSystemId: string;
  destinationRegion: string;
  destinationFileSystemId: string;
  status: string;
}
