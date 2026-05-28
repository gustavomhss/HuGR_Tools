import type { ToolModule } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { RouteExposureAuditInput } from "./schema.js";
import { routeExposureAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, VercelClient> = {
  name: meta.name,
  description: meta.description,
  schema: RouteExposureAuditInput,
  handler: routeExposureAuditHandler as ToolModule<unknown, VercelClient>["handler"],
};
