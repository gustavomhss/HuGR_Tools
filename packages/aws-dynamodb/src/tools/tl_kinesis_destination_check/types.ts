export interface KinesisDestinationItem {
  tableName: string;
  streamArn: string;
  destinationStatus: string;
}
