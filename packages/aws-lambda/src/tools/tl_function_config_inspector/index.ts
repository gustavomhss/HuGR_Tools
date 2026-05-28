import type { ToolModule } from "@hugr/kernel/tool";
import type { LambdaClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { FunctionConfigInspectorInput } from "./schema.js";
import { functionConfigInspectorHandler } from "./handler.js";

export const tool: ToolModule<unknown, LambdaClient> = {
  name: meta.name,
  description: meta.description,
  schema: FunctionConfigInspectorInput,
  handler: functionConfigInspectorHandler as ToolModule<unknown, LambdaClient>["handler"],
};
