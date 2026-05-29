import type { ToolModule } from "@hugr/kernel/tool";
import type { EC2Provider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { RegionServiceMapInput } from "./schema.js";
import { regionServiceMapHandler } from "./handler.js";

export const tool: ToolModule<unknown, EC2Provider> = {
  name: meta.name,
  description: meta.description,
  schema: RegionServiceMapInput,
  handler: regionServiceMapHandler as ToolModule<unknown, EC2Provider>["handler"],
};
