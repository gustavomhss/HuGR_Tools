import type { ToolModule } from "@hugr/kernel/tool";
import type { LambdaClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { FunctionListOverviewInput } from "./schema.js";
import { functionListOverviewHandler } from "./handler.js";

export const tool: ToolModule<unknown, LambdaClient> = {
  name: meta.name,
  description: meta.description,
  schema: FunctionListOverviewInput,
  handler: functionListOverviewHandler as ToolModule<unknown, LambdaClient>["handler"],
};
