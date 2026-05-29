import type { ToolModule } from "@hugr/kernel/tool";
import type { S3Provider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { BucketVersioningInput } from "./schema.js";
import { bucketVersioningHandler } from "./handler.js";

export const tool: ToolModule<unknown, S3Provider> = {
  name: meta.name,
  description: meta.description,
  schema: BucketVersioningInput,
  handler: bucketVersioningHandler as ToolModule<unknown, S3Provider>["handler"],
};
