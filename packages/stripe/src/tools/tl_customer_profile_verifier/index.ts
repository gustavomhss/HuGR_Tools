import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { CustomerProfileVerifierInput } from "./schema.js";
import { customerProfileVerifierHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: CustomerProfileVerifierInput,
  handler: customerProfileVerifierHandler as ToolModule<unknown, StripeClient>["handler"],
};
