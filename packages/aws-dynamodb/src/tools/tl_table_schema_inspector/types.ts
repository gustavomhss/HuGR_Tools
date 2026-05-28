// Internal types for table schema inspector handler

export interface AttributeDefinition {
  name: string;
  type: string;
}

export interface IndexSummary {
  name: string;
  keySchema: string;
  projection: string;
  status: string;
  itemCount: number;
}
