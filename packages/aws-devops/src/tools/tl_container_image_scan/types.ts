// Internal types for container image scan handler

export interface ContainerImageScanResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
