import type { ToolModule } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { AutofixStatusCheckInput } from "./schema.js";
import { autofixStatusCheckHandler } from "./handler.js";

export const tool: ToolModule<unknown, SentryClient> = {
  name: meta.name,
  description: meta.description,
  schema: AutofixStatusCheckInput,
  handler: autofixStatusCheckHandler as ToolModule<unknown, SentryClient>["handler"],
};
