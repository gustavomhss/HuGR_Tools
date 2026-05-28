// Internal types for SageMaker endpoint health handler

export interface EndpointSummary {
  name: string;
  status: string;
  creationTime: string;
  lastModifiedTime: string;
  instanceType: string;
  instanceCount: number;
  variantName: string;
  modelName: string;
}
