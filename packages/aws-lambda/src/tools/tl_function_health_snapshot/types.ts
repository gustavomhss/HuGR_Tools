// Internal types for function health snapshot handler

export interface FunctionSummary {
  name: string;
  runtime: string;
  memory: number;
  timeout: number;
  state: string;
  architecture: string;
  packageType: string;
  codeSize: number;
  lastModified: string;
  handler: string;
  hasVpc: boolean;
  layerCount: number;
}

export interface ConcurrencySummary {
  reserved: number | null;
  provisionedConfigs: ProvisionedConcurrencyItem[];
}

export interface ProvisionedConcurrencyItem {
  qualifier: string;
  requested: number;
  available: number;
  allocated: number;
  status: string;
}

export interface UrlConfigItem {
  url: string;
  authType: string;
  invokeMode: string;
  corsOrigins: string;
}

export interface EventSourceItem {
  uuid: string;
  sourceType: string;
  state: string;
  batchSize: number;
  lastResult: string;
}
