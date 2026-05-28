// Internal types for async invocation config
export interface AsyncConfigEntry {
  functionName: string;
  maxRetries: number;
  maxEventAge: number;
  onSuccess: string;
  onFailure: string;
}
