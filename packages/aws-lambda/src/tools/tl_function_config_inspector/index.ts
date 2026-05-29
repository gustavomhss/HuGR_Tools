import type { ToolModule } from "@hugr/kernel/tool";
import type { LambdaProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { FunctionConfigInspectorInput } from "./schema.js";
import { functionConfigInspectorHandler } from "./handler.js";

export const tool: ToolModule<unknown, LambdaProvider> = {
  name: meta.name,
  description: meta.description,
  schema: FunctionConfigInspectorInput,
  handler: functionConfigInspectorHandler as ToolModule<unknown, LambdaProvider>["handler"],
};
