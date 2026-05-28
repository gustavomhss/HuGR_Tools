import type { ToolModule } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { LatencySpikeInvestigationInput } from "./schema.js";
import { latencySpikeInvestigationHandler } from "./handler.js";

export const tool: ToolModule<unknown, SentryClient> = {
  name: meta.name,
  description: meta.description,
  schema: LatencySpikeInvestigationInput,
  handler: latencySpikeInvestigationHandler as ToolModule<unknown, SentryClient>["handler"],
};
