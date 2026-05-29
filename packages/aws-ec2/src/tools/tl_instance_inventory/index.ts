import type { ToolModule } from "@hugr/kernel/tool";
import type { EC2Provider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { InstanceInventoryInput } from "./schema.js";
import { instanceInventoryHandler } from "./handler.js";

export const tool: ToolModule<unknown, EC2Provider> = {
  name: meta.name,
  description: meta.description,
  schema: InstanceInventoryInput,
  handler: instanceInventoryHandler as ToolModule<unknown, EC2Provider>["handler"],
};
