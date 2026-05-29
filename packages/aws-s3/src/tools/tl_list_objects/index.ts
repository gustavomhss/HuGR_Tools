import type { ToolModule } from "@hugr/kernel/tool";
import type { S3Provider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ListObjectsInput } from "./schema.js";
import { listObjectsHandler } from "./handler.js";

export const tool: ToolModule<unknown, S3Provider> = {
  name: meta.name,
  description: meta.description,
  schema: ListObjectsInput,
  handler: listObjectsHandler as ToolModule<unknown, S3Provider>["handler"],
};
