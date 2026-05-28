// Internal types for filesystem inventory
export interface FilesystemSummary {
  fileSystemId: string;
  name: string;
  lifecycleState: string;
  sizeInBytes: number;
  throughputMode: string;
  performanceMode: string;
  encrypted: boolean;
}
