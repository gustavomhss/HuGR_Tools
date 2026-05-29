import type { ToolModule } from "@hugr/kernel/tool";
import type { S3Provider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { BucketTaggingInput } from "./schema.js";
import { bucketTaggingHandler } from "./handler.js";

export const tool: ToolModule<unknown, S3Provider> = {
  name: meta.name,
  description: meta.description,
  schema: BucketTaggingInput,
  handler: bucketTaggingHandler as ToolModule<unknown, S3Provider>["handler"],
};
