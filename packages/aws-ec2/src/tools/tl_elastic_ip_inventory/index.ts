import type { ToolModule } from "@hugr/kernel/tool";
import type { EC2Provider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ElasticIpInventoryInput } from "./schema.js";
import { elasticIpInventoryHandler } from "./handler.js";

export const tool: ToolModule<unknown, EC2Provider> = {
  name: meta.name,
  description: meta.description,
  schema: ElasticIpInventoryInput,
  handler: elasticIpInventoryHandler as ToolModule<unknown, EC2Provider>["handler"],
};
