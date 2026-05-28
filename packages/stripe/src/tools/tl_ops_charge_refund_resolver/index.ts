import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { OpsChargeRefundResolverInput } from "./schema.js";
import { opsChargeRefundResolverHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: OpsChargeRefundResolverInput,
  handler: opsChargeRefundResolverHandler as ToolModule<unknown, StripeClient>["handler"],
};
