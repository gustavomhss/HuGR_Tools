import type { ToolModule } from "@hugr/kernel/tool";
import type { EC2Client } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { InstanceStatusCheckInput } from "./schema.js";
import { instanceStatusCheckHandler } from "./handler.js";

export const tool: ToolModule<unknown, EC2Client> = {
  name: meta.name,
  description: meta.description,
  schema: InstanceStatusCheckInput,
  handler: instanceStatusCheckHandler as ToolModule<unknown, EC2Client>["handler"],
};
