import type { ToolModule } from "@hugr/kernel/tool";
import type { S3Client } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { BucketAclInput } from "./schema.js";
import { bucketAclHandler } from "./handler.js";

export const tool: ToolModule<unknown, S3Client> = {
  name: meta.name,
  description: meta.description,
  schema: BucketAclInput,
  handler: bucketAclHandler as ToolModule<unknown, S3Client>["handler"],
};
