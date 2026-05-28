import type { ToolModule } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ErrorBacklogOverviewInput } from "./schema.js";
import { errorBacklogOverviewHandler } from "./handler.js";

export const tool: ToolModule<unknown, SentryClient> = {
  name: meta.name,
  description: meta.description,
  schema: ErrorBacklogOverviewInput,
  handler: errorBacklogOverviewHandler as ToolModule<unknown, SentryClient>["handler"],
};
