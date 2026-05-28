// Internal types for alias traffic analyzer
export interface AliasDetail {
  name: string;
  version: string;
  description: string;
  routingWeights: Record<string, number>;
}
