import type { ToolModule } from "@hugr/kernel/tool";
import type { LambdaProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { EventSourceTriageInput } from "./schema.js";
import { eventSourceTriageHandler } from "./handler.js";

export const tool: ToolModule<unknown, LambdaProvider> = {
  name: meta.name,
  description: meta.description,
  schema: EventSourceTriageInput,
  handler: eventSourceTriageHandler as ToolModule<unknown, LambdaProvider>["handler"],
};
