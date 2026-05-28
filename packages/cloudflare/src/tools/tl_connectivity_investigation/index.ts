import type { ToolModule } from "@hugr/kernel/tool";
import type { CloudflareClient } from "../../adapter/client";
import { meta } from "./meta.js";
import { ConnectivityInvestigationInput } from "./schema.js";
import { connectivityInvestigationHandler } from "./handler.js";
import { FREE_TOOLS } from "../../constants.js";

export const tool: ToolModule<unknown, CloudflareClient> = {
  name: meta.name,
  description: meta.description,
  schema: ConnectivityInvestigationInput,
  handler: connectivityInvestigationHandler as ToolModule<unknown, CloudflareClient>["handler"],
  premium: !FREE_TOOLS.some((n) => n === meta.name),
};
