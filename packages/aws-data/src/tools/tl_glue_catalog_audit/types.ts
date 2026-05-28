// Internal types for Glue catalog audit

export interface DatabaseRow {
  name: string;
  locationUri: string;
  tableCount: number;
  createTime: string;
}

export interface TableRow {
  name: string;
  tableType: string;
  columns: number;
  storageFormat: string;
  location: string;
  updateTime: string;
}
