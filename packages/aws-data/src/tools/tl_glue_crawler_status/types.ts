// Internal types for Glue crawler status

export interface CrawlerRow {
  name: string;
  state: string;
  databaseName: string;
  schedule: string;
  lastCrawlStatus: string;
  lastCrawlDuration: string;
  tablesCreated: number;
  tablesUpdated: number;
}
