import type { ToolModule } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { InactiveLicenseHunterInput } from "./schema.js";
import { inactiveLicenseHunterHandler } from "./handler.js";

export const tool: ToolModule<unknown, PagerDutyClient> = {
  name: meta.name,
  description: meta.description,
  schema: InactiveLicenseHunterInput,
  handler: inactiveLicenseHunterHandler as ToolModule<unknown, PagerDutyClient>["handler"],
};
