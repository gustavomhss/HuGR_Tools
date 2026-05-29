import type { ToolModule } from "@hugr/kernel/tool";
import type { LambdaProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { LambdaSecurityPostureInput } from "./schema.js";
import { lambdaSecurityPostureHandler } from "./handler.js";

export const tool: ToolModule<unknown, LambdaProvider> = {
  name: meta.name,
  description: meta.description,
  schema: LambdaSecurityPostureInput,
  handler: lambdaSecurityPostureHandler as ToolModule<unknown, LambdaProvider>["handler"],
};
