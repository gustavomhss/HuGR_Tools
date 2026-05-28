// Internal types for sns delivery status handler

export interface SnsDeliveryStatusResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
