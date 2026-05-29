import type { ToolModule } from "@hugr/kernel/tool";
import type { LambdaProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ConcurrencyCapacityPlannerInput } from "./schema.js";
import { concurrencyCapacityPlannerHandler } from "./handler.js";

export const tool: ToolModule<unknown, LambdaProvider> = {
  name: meta.name,
  description: meta.description,
  schema: ConcurrencyCapacityPlannerInput,
  handler: concurrencyCapacityPlannerHandler as ToolModule<unknown, LambdaProvider>["handler"],
};
