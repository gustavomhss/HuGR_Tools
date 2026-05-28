// Internal types for Proton environment status handler

export interface ProtonEnvironmentStatusResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
