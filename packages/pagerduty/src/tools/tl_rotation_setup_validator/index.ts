import type { ToolModule } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { RotationSetupValidatorInput } from "./schema.js";
import { rotationSetupValidatorHandler } from "./handler.js";

export const tool: ToolModule<unknown, PagerDutyClient> = {
  name: meta.name,
  description: meta.description,
  schema: RotationSetupValidatorInput,
  handler: rotationSetupValidatorHandler as ToolModule<unknown, PagerDutyClient>["handler"],
};
