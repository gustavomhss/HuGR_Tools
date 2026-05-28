// Internal types for account limits check
export interface AccountLimits {
  totalCodeSize: number;
  codeSizeUnzipped: number;
  codeSizeZipped: number;
  concurrentExecutions: number;
  unreservedConcurrentExecutions: number;
}

export interface AccountUsage {
  totalCodeSize: number;
  functionCount: number;
}
