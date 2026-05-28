import type { ToolModule } from "@hugr/kernel/tool";
import type { LambdaClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { AsyncInvocationConfigInput } from "./schema.js";
import { asyncInvocationConfigHandler } from "./handler.js";

export const tool: ToolModule<unknown, LambdaClient> = {
  name: meta.name,
  description: meta.description,
  schema: AsyncInvocationConfigInput,
  handler: asyncInvocationConfigHandler as ToolModule<unknown, LambdaClient>["handler"],
};
