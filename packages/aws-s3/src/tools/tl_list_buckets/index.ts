import type { ToolModule } from "@hugr/kernel/tool";
import type { S3Client } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ListBucketsInput } from "./schema.js";
import { listBucketsHandler } from "./handler.js";

export const tool: ToolModule<unknown, S3Client> = {
  name: meta.name,
  description: meta.description,
  schema: ListBucketsInput,
  handler: listBucketsHandler as ToolModule<unknown, S3Client>["handler"],
};
