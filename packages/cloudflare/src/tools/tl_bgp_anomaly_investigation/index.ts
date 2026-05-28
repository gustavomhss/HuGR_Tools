import type { ToolModule } from "@hugr/kernel/tool";
import type { CloudflareClient } from "../../adapter/client";
import { meta } from "./meta.js";
import { BgpAnomalyInvestigationInput } from "./schema.js";
import { bgpAnomalyInvestigationHandler } from "./handler.js";
import { FREE_TOOLS } from "../../constants.js";

export const tool: ToolModule<unknown, CloudflareClient> = {
  name: meta.name,
  description: meta.description,
  schema: BgpAnomalyInvestigationInput,
  handler: bgpAnomalyInvestigationHandler as ToolModule<unknown, CloudflareClient>["handler"],
  premium: !FREE_TOOLS.some((n) => n === meta.name),
};
