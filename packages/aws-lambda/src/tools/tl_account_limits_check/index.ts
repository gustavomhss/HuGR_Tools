import type { ToolModule } from "@hugr/kernel/tool";
import type { LambdaProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { AccountLimitsCheckInput } from "./schema.js";
import { accountLimitsCheckHandler } from "./handler.js";

export const tool: ToolModule<unknown, LambdaProvider> = {
  name: meta.name,
  description: meta.description,
  schema: AccountLimitsCheckInput,
  handler: accountLimitsCheckHandler as ToolModule<unknown, LambdaProvider>["handler"],
};
