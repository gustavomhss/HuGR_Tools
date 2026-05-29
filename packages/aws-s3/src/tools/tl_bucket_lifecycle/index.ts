import type { ToolModule } from "@hugr/kernel/tool";
import type { S3Provider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { BucketLifecycleInput } from "./schema.js";
import { bucketLifecycleHandler } from "./handler.js";

export const tool: ToolModule<unknown, S3Provider> = {
  name: meta.name,
  description: meta.description,
  schema: BucketLifecycleInput,
  handler: bucketLifecycleHandler as ToolModule<unknown, S3Provider>["handler"],
};
