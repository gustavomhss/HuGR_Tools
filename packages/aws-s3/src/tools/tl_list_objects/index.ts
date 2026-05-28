import type { ToolModule } from "@hugr/kernel/tool";
import type { S3Client } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ListObjectsInput } from "./schema.js";
import { listObjectsHandler } from "./handler.js";

export const tool: ToolModule<unknown, S3Client> = {
  name: meta.name,
  description: meta.description,
  schema: ListObjectsInput,
  handler: listObjectsHandler as ToolModule<unknown, S3Client>["handler"],
};
