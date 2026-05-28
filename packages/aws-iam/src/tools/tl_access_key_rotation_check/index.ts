import type { ToolModule } from "@hugr/kernel/tool";
import type { IAMClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { AccessKeyRotationCheckInput } from "./schema.js";
import { accessKeyRotationCheckHandler } from "./handler.js";

export const tool: ToolModule<unknown, IAMClient> = {
  name: meta.name,
  description: meta.description,
  schema: AccessKeyRotationCheckInput,
  handler: accessKeyRotationCheckHandler as ToolModule<unknown, IAMClient>["handler"],
};
