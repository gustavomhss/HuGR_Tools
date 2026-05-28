import type { ToolModule } from "@hugr/kernel/tool";
import type { LambdaClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ConcurrencyCapacityPlannerInput } from "./schema.js";
import { concurrencyCapacityPlannerHandler } from "./handler.js";

export const tool: ToolModule<unknown, LambdaClient> = {
  name: meta.name,
  description: meta.description,
  schema: ConcurrencyCapacityPlannerInput,
  handler: concurrencyCapacityPlannerHandler as ToolModule<unknown, LambdaClient>["handler"],
};
