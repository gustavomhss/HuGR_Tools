import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { CardCancellationVerifierInput } from "./schema.js";
import { cardCancellationVerifierHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: CardCancellationVerifierInput,
  handler: cardCancellationVerifierHandler as ToolModule<unknown, StripeClient>["handler"],
};
