// Internal types for layer dependency audit

export interface LayerSummary {
  name: string;
  latestVersion: number;
  runtimes: string[];
  architectures: string[];
  description: string;
}
