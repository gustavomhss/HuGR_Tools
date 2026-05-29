import type { ToolModule } from "@hugr/kernel/tool";
import type { LambdaProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { FunctionUrlExposureInput } from "./schema.js";
import { functionUrlExposureHandler } from "./handler.js";

export const tool: ToolModule<unknown, LambdaProvider> = {
  name: meta.name,
  description: meta.description,
  schema: FunctionUrlExposureInput,
  handler: functionUrlExposureHandler as ToolModule<unknown, LambdaProvider>["handler"],
};
