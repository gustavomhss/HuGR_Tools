import type { ToolModule } from "@hugr/kernel/tool";
import type { LambdaClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { FunctionUrlExposureInput } from "./schema.js";
import { functionUrlExposureHandler } from "./handler.js";

export const tool: ToolModule<unknown, LambdaClient> = {
  name: meta.name,
  description: meta.description,
  schema: FunctionUrlExposureInput,
  handler: functionUrlExposureHandler as ToolModule<unknown, LambdaClient>["handler"],
};
