import type { ToolModule } from "@hugr/kernel/tool";
import type { CloudflareClient } from "../../adapter/client";
import { meta } from "./meta.js";
import { LogDestinationReadinessInput } from "./schema.js";
import { logDestinationReadinessHandler } from "./handler.js";
import { FREE_TOOLS } from "../../constants.js";

export const tool: ToolModule<unknown, CloudflareClient> = {
  name: meta.name,
  description: meta.description,
  schema: LogDestinationReadinessInput,
  handler: logDestinationReadinessHandler as ToolModule<unknown, CloudflareClient>["handler"],
  premium: !FREE_TOOLS.some((n) => n === meta.name),
};
