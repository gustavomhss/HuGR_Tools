// Internal types for log error investigation

export interface ErrorPattern {
  pattern: string;
  count: number;
  firstSeen: string;
  lastSeen: string;
  sampleMessage: string;
}

export interface ErrorSummary {
  totalErrors: number;
  uniquePatterns: number;
  affectedStreams: number;
  patterns: ErrorPattern[];
}
