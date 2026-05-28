import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { KycSessionTriageInput } from "./schema.js";
import { kycSessionTriageHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: KycSessionTriageInput,
  handler: kycSessionTriageHandler as ToolModule<unknown, StripeClient>["handler"],
};
