// Internal types for describe log streams

export interface LogStreamRow {
  name: string;
  storedBytes: number;
  firstEvent: string;
  lastEvent: string;
  lastIngestion: string;
}
