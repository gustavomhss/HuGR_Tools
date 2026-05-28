import type { ToolModule } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { CheckGatedPromotionInput } from "./schema.js";
import { checkGatedPromotionHandler } from "./handler.js";

export const tool: ToolModule<unknown, VercelClient> = {
  name: meta.name,
  description: meta.description,
  schema: CheckGatedPromotionInput,
  handler: checkGatedPromotionHandler as ToolModule<unknown, VercelClient>["handler"],
};
