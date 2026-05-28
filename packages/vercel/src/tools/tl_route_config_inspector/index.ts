import type { ToolModule } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { RouteConfigInspectorInput } from "./schema.js";
import { routeConfigInspectorHandler } from "./handler.js";

export const tool: ToolModule<unknown, VercelClient> = {
  name: meta.name,
  description: meta.description,
  schema: RouteConfigInspectorInput,
  handler: routeConfigInspectorHandler as ToolModule<unknown, VercelClient>["handler"],
};
