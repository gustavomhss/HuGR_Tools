import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsCostProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ReservedInstanceUtilizationInput } from "./schema.js";
import { reservedInstanceUtilizationHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsCostProvider> = {
  name: meta.name,
  description: meta.description,
  schema: ReservedInstanceUtilizationInput,
  handler: reservedInstanceUtilizationHandler as ToolModule<unknown, AwsCostProvider>["handler"],
};
