import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { TransferReversalContextInput } from "./schema.js";
import { transferReversalContextHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: TransferReversalContextInput,
  handler: transferReversalContextHandler as ToolModule<unknown, StripeClient>["handler"],
};
