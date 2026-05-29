import type { ToolModule } from "@hugr/kernel/tool";
import type { EC2Provider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { RouteTableAnalysisInput } from "./schema.js";
import { routeTableAnalysisHandler } from "./handler.js";

export const tool: ToolModule<unknown, EC2Provider> = {
  name: meta.name,
  description: meta.description,
  schema: RouteTableAnalysisInput,
  handler: routeTableAnalysisHandler as ToolModule<unknown, EC2Provider>["handler"],
};
