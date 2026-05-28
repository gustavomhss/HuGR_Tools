// Internal types for message delivery health handler

export interface MessageDeliveryHealthResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
