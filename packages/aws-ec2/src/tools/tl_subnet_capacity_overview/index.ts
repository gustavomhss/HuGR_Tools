import type { ToolModule } from "@hugr/kernel/tool";
import type { EC2Provider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SubnetCapacityOverviewInput } from "./schema.js";
import { subnetCapacityOverviewHandler } from "./handler.js";

export const tool: ToolModule<unknown, EC2Provider> = {
  name: meta.name,
  description: meta.description,
  schema: SubnetCapacityOverviewInput,
  handler: subnetCapacityOverviewHandler as ToolModule<unknown, EC2Provider>["handler"],
};
