// Internal types for function list overview
export interface FunctionRow {
  name: string;
  runtime: string;
  memory: number;
  timeout: number;
  codeSize: number;
  state: string;
  lastModified: string;
}
