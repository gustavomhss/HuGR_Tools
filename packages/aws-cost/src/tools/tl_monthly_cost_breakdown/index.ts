import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsCostProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { MonthlyCostBreakdownInput } from "./schema.js";
import { monthlyCostBreakdownHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsCostProvider> = {
  name: meta.name,
  description: meta.description,
  schema: MonthlyCostBreakdownInput,
  handler: monthlyCostBreakdownHandler as ToolModule<unknown, AwsCostProvider>["handler"],
};
