import type { ToolModule } from "@hugr/kernel/tool";
import type { S3Provider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { BucketAclInput } from "./schema.js";
import { bucketAclHandler } from "./handler.js";

export const tool: ToolModule<unknown, S3Provider> = {
  name: meta.name,
  description: meta.description,
  schema: BucketAclInput,
  handler: bucketAclHandler as ToolModule<unknown, S3Provider>["handler"],
};
