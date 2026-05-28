import { z } from "zod";

export const TableSchemaInspectorInput = z.object({
  table_name: z.string().describe("DynamoDB table name"),
});

export type TableSchemaInspectorParams = z.infer<typeof TableSchemaInspectorInput>;
