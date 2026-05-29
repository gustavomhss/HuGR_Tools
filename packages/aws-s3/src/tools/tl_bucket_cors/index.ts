import type { ToolModule } from "@hugr/kernel/tool";
import type { S3Provider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { BucketCorsInput } from "./schema.js";
import { bucketCorsHandler } from "./handler.js";

export const tool: ToolModule<unknown, S3Provider> = {
  name: meta.name,
  description: meta.description,
  schema: BucketCorsInput,
  handler: bucketCorsHandler as ToolModule<unknown, S3Provider>["handler"],
};
