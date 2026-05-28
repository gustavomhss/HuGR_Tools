// Internal types for Glacier vault inventory handler

export interface GlacierVaultRow {
  name: string;
  archives: number;
  sizeBytes: number;
  creationDate: string;
  lastInventoryDate: string;
}
