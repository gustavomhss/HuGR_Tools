import type { ToolModule } from "@hugr/kernel/tool";
import type { LambdaProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { AsyncInvocationConfigInput } from "./schema.js";
import { asyncInvocationConfigHandler } from "./handler.js";

export const tool: ToolModule<unknown, LambdaProvider> = {
  name: meta.name,
  description: meta.description,
  schema: AsyncInvocationConfigInput,
  handler: asyncInvocationConfigHandler as ToolModule<unknown, LambdaProvider>["handler"],
};
