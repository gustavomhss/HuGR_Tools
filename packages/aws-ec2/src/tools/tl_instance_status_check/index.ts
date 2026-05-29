import type { ToolModule } from "@hugr/kernel/tool";
import type { EC2Provider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { InstanceStatusCheckInput } from "./schema.js";
import { instanceStatusCheckHandler } from "./handler.js";

export const tool: ToolModule<unknown, EC2Provider> = {
  name: meta.name,
  description: meta.description,
  schema: InstanceStatusCheckInput,
  handler: instanceStatusCheckHandler as ToolModule<unknown, EC2Provider>["handler"],
};
