import type { ToolModule } from "@hugr/kernel/tool";
import type { LambdaClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { AccountLimitsCheckInput } from "./schema.js";
import { accountLimitsCheckHandler } from "./handler.js";

export const tool: ToolModule<unknown, LambdaClient> = {
  name: meta.name,
  description: meta.description,
  schema: AccountLimitsCheckInput,
  handler: accountLimitsCheckHandler as ToolModule<unknown, LambdaClient>["handler"],
};
