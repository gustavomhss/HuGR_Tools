// Internal types for layer version inventory
export interface LayerVersionDetail {
  version: number;
  description: string;
  runtimes: string[];
  architectures: string[];
  createdDate: string;
}
