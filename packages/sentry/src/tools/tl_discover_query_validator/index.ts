import type { ToolModule } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { DiscoverQueryValidatorInput } from "./schema.js";
import { discoverQueryValidatorHandler } from "./handler.js";

export const tool: ToolModule<unknown, SentryClient> = {
  name: meta.name,
  description: meta.description,
  schema: DiscoverQueryValidatorInput,
  handler: discoverQueryValidatorHandler as ToolModule<unknown, SentryClient>["handler"],
};
