// Internal types for backup vault inventory handler

export interface VaultRow {
  name: string;
  recoveryPoints: number;
  encrypted: boolean;
  creationDate: string;
}
