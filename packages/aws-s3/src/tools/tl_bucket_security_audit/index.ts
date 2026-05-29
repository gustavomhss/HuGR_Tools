import type { ToolModule } from "@hugr/kernel/tool";
import type { S3Provider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { BucketSecurityAuditInput } from "./schema.js";
import { bucketSecurityAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, S3Provider> = {
  name: meta.name,
  description: meta.description,
  schema: BucketSecurityAuditInput,
  handler: bucketSecurityAuditHandler as ToolModule<unknown, S3Provider>["handler"],
};
