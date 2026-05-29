import type { ToolModule } from "@hugr/kernel/tool";
import type { S3Provider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { BucketLocationInput } from "./schema.js";
import { bucketLocationHandler } from "./handler.js";

export const tool: ToolModule<unknown, S3Provider> = {
  name: meta.name,
  description: meta.description,
  schema: BucketLocationInput,
  handler: bucketLocationHandler as ToolModule<unknown, S3Provider>["handler"],
};
