// Internal types for table list overview handler

export interface TableOverviewItem {
  name: string;
  status: string;
  itemCount: number;
  sizeBytes: number;
  billingMode: string;
  tableClass: string;
}
