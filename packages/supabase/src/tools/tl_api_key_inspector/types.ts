import type { ApiKeyInspectorParams } from "./schema.js";

export type { ApiKeyInspectorParams };

export interface ApiKeyItem {
  id: string;
  name: string;
  api_key: string;
  prefix: string;
  type: string;
  hash: string;
  description?: string;
}
