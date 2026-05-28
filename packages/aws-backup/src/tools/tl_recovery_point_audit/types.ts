// Internal types for recovery point audit handler

export interface RecoveryPointRow {
  arn: string;
  resourceType: string;
  status: string;
  creationDate: string;
  expiryDate: string;
  sizeBytes: number;
  encrypted: boolean;
}
