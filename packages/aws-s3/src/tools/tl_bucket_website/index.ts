import type { ToolModule } from "@hugr/kernel/tool";
import type { S3Provider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { BucketWebsiteInput } from "./schema.js";
import { bucketWebsiteHandler } from "./handler.js";

export const tool: ToolModule<unknown, S3Provider> = {
  name: meta.name,
  description: meta.description,
  schema: BucketWebsiteInput,
  handler: bucketWebsiteHandler as ToolModule<unknown, S3Provider>["handler"],
};
