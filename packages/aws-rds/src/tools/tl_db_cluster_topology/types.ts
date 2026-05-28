// Internal types for cluster topology
export interface ClusterSummary {
  identifier: string;
  engine: string;
  version: string;
  status: string;
  members: number;
  writerEndpoint: string;
  readerEndpoint: string;
}
