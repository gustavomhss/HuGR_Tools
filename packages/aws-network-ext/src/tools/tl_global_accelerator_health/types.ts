// Internal types for Global Accelerator health handler

export interface GlobalAcceleratorHealthResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
