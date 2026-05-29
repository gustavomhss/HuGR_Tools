import type { ToolModule } from "@hugr/kernel/tool";
import type { S3Provider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { BucketLoggingInput } from "./schema.js";
import { bucketLoggingHandler } from "./handler.js";

export const tool: ToolModule<unknown, S3Provider> = {
  name: meta.name,
  description: meta.description,
  schema: BucketLoggingInput,
  handler: bucketLoggingHandler as ToolModule<unknown, S3Provider>["handler"],
};
