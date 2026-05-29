import type { ToolModule } from "@hugr/kernel/tool";
import type { LambdaProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { FunctionListOverviewInput } from "./schema.js";
import { functionListOverviewHandler } from "./handler.js";

export const tool: ToolModule<unknown, LambdaProvider> = {
  name: meta.name,
  description: meta.description,
  schema: FunctionListOverviewInput,
  handler: functionListOverviewHandler as ToolModule<unknown, LambdaProvider>["handler"],
};
