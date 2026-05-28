// Internal types for Direct Connect status handler

export interface DirectConnectStatusResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
